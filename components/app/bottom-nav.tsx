"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { useChats } from "@/components/chat/chats-provider";
import { useNotifications } from "@/components/notifications/notifications-provider";
import {
  BellIcon,
  ChatIcon,
  HomeIcon,
  SearchIcon,
  UserIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { t, type MessageKey } from "@/lib/i18n";

interface NavItem {
  href: string;
  label: MessageKey;
  Icon: typeof HomeIcon;
  badge?: "notifications" | "chats";
}

const ITEMS: NavItem[] = [
  { href: "/", label: "nav.feed", Icon: HomeIcon },
  { href: "/search", label: "nav.search", Icon: SearchIcon },
  { href: "/chats", label: "nav.chats", Icon: ChatIcon, badge: "chats" },
  { href: "/notifications", label: "nav.notifications", Icon: BellIcon, badge: "notifications" },
  { href: "/profile", label: "nav.profile", Icon: UserIcon },
];

const LAST_INDEX = ITEMS.length - 1;

function isItemActive(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function clampIndex(value: number): number {
  if (value < 0) return 0;
  if (value > LAST_INDEX) return LAST_INDEX;
  return value;
}

interface GestureState {
  pointerId: number;
  startIndex: number;
  startX: number;
  startY: number;
}

/**
 * Floating glass bottom navigation pill scoped to the max-w-md app frame.
 *
 * - Five tabs with the active bubble sliding behind the current tab (~220ms).
 * - Tap switches tabs; press and drag across the bar moves the bubble with the
 *   finger and selects the tab under it on release.
 * - Hides on scroll down, returns on scroll up / at the top / on focus / route
 *   change. Only transform and opacity animate; reduced motion snaps.
 * - Keyboard: Tab focuses tabs, ArrowLeft/ArrowRight/Home/End move focus,
 *   Enter opens the focused tab; focus-visible uses a rounded ring.
 */
export function BottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { unreadCount: notificationUnread } = useNotifications();
  const { unreadCount: chatUnread } = useChats();

  const activeIndex = Math.max(
    0,
    ITEMS.findIndex((item) => isItemActive(item.href, pathname)),
  );

  const navRef = useRef<HTMLElement | null>(null);
  const gestureRef = useRef<GestureState | null>(null);
  const draggingRef = useRef(false);
  const dragPosRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);

  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [dragPos, setDragPos] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hidden, setHidden] = useState(false);
  /** 2-second interaction glow/bounce, restarted on hover, press and navigation. */
  const [energized, setEnergized] = useState(false);
  const energyTimerRef = useRef<number | null>(null);
  const energyFrameRef = useRef<number | null>(null);

  const energize = useCallback(() => {
    if (energyTimerRef.current !== null) {
      window.clearTimeout(energyTimerRef.current);
      energyTimerRef.current = null;
    }
    if (energyFrameRef.current !== null) {
      window.cancelAnimationFrame(energyFrameRef.current);
      energyFrameRef.current = null;
    }
    // Remove the animation class for a frame, then re-add it so the 2s
    // animation restarts without remounting any clickable link/icon node.
    setEnergized(false);
    energyFrameRef.current = window.requestAnimationFrame(() => {
      energyFrameRef.current = window.requestAnimationFrame(() => {
        energyFrameRef.current = null;
        setEnergized(true);
        energyTimerRef.current = window.setTimeout(() => {
          energyTimerRef.current = null;
          setEnergized(false);
        }, 2000);
      });
    });
  }, []);

  useEffect(() => {
    return () => {
      if (energyTimerRef.current !== null) window.clearTimeout(energyTimerRef.current);
      if (energyFrameRef.current !== null) window.cancelAnimationFrame(energyFrameRef.current);
    };
  }, []);

  // Clear any drag preview after navigation settles and always show the bar
  // on a new screen.
  useEffect(() => {
    setPreviewIndex(null);
    setDragPos(null);
    dragPosRef.current = null;
    draggingRef.current = false;
    setDragging(false);
    setHidden(false);
    energize();
  }, [pathname, energize]);

  // Hide on scroll down, show on scroll up / at the top of the page.
  useEffect(() => {
    let lastY = Math.max(0, window.scrollY);
    let accumulated = 0;

    const onScroll = () => {
      const y = Math.max(0, window.scrollY);
      if (y <= 64) {
        accumulated = 0;
        lastY = y;
        setHidden(false);
        return;
      }
      const delta = y - lastY;
      lastY = y;
      if (delta > 0) {
        accumulated = accumulated > 0 ? accumulated + delta : delta;
        if (accumulated > 14) setHidden(true);
      } else if (delta < 0) {
        accumulated = accumulated < 0 ? accumulated + delta : delta;
        if (accumulated < -10) setHidden(false);
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Keyboard focus inside the bar always brings it back into view.
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[data-nav-shell]")) setHidden(false);
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (gestureRef.current) return;
    energize();

    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest("a[data-nav-index]");
    if (!(link instanceof HTMLAnchorElement) || !navRef.current?.contains(link)) return;
    const indexAttr = link.getAttribute("data-nav-index");
    const startIndex =
      indexAttr !== null ? clampIndex(Number(indexAttr)) : activeIndex;

    suppressClickRef.current = false;
    draggingRef.current = false;
    dragPosRef.current = null;
    gestureRef.current = {
      pointerId: event.pointerId,
      startIndex,
      startX: event.clientX,
      startY: event.clientY,
    };
    setPreviewIndex(startIndex);
    setDragPos(null);
    setDragging(false);

    const onMove = (moveEvent: PointerEvent) => {
      const gesture = gestureRef.current;
      if (!gesture || moveEvent.pointerId !== gesture.pointerId) return;
      const dx = moveEvent.clientX - gesture.startX;
      const dy = moveEvent.clientY - gesture.startY;

      if (!draggingRef.current) {
        if (Math.abs(dx) <= 7 || Math.abs(dx) < Math.abs(dy)) return;
        draggingRef.current = true;
        setDragging(true);
      }

      if (moveEvent.cancelable) moveEvent.preventDefault();
      const nav = navRef.current;
      if (!nav) return;
      const rect = nav.getBoundingClientRect();
      const cell = (rect.width - 8) / ITEMS.length;
      if (cell <= 0) return;
      const raw = (moveEvent.clientX - rect.left - 4) / cell;
      const position = clampIndex(raw - 0.5);
      dragPosRef.current = position;
      setDragPos(position);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };

    const finish = (endEvent: PointerEvent, cancelled: boolean) => {
      const gesture = gestureRef.current;
      if (!gesture || endEvent.pointerId !== gesture.pointerId) return;
      cleanup();
      gestureRef.current = null;

      const wasDragging = draggingRef.current;
      const finalPosition = dragPosRef.current ?? gesture.startIndex;
      draggingRef.current = false;
      dragPosRef.current = null;
      setDragging(false);
      setDragPos(null);

      if (cancelled) {
        setPreviewIndex(null);
        return;
      }

      if (wasDragging) {
        const targetIndex = clampIndex(Math.round(finalPosition));
        setPreviewIndex(targetIndex);
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 350);
        if (targetIndex !== activeIndex) {
          router.push(ITEMS[targetIndex].href);
        }
        return;
      }

      // Simple tap: let the link handle navigation. If the pointer was
      // released somewhere else, drop the temporary preview.
      const upTarget =
        endEvent.target instanceof Element
          ? endEvent.target.closest("[data-nav-index]")
          : null;
      const upIndex =
        upTarget instanceof Element && navRef.current?.contains(upTarget)
          ? Number(upTarget.getAttribute("data-nav-index"))
          : Number.NaN;
      if (upIndex !== gesture.startIndex) setPreviewIndex(null);
    };

    const onUp = (upEvent: PointerEvent) => finish(upEvent, false);
    const onCancel = (cancelEvent: PointerEvent) => finish(cancelEvent, true);

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const handleClickCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (suppressClickRef.current) {
      event.preventDefault();
      event.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const key = event.key;
    if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Home" && key !== "End") {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest("a[data-nav-index]");
    if (!(link instanceof HTMLAnchorElement) || !navRef.current?.contains(link)) return;
    event.preventDefault();

    const current = clampIndex(Number(link.getAttribute("data-nav-index")));
    let next = current;
    if (key === "ArrowRight") next = (current + 1) % ITEMS.length;
    else if (key === "ArrowLeft") next = (current - 1 + ITEMS.length) % ITEMS.length;
    else if (key === "Home") next = 0;
    else next = LAST_INDEX;

    const links = navRef.current.querySelectorAll<HTMLAnchorElement>("a[data-nav-index]");
    links[next]?.focus();
  };

  const bubblePosition = dragPos ?? previewIndex ?? activeIndex;

  return (
    <div
      data-nav-shell="true"
      data-hidden={hidden ? "true" : "false"}
      className="nav-shell pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-md px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
    >
      <nav
        ref={navRef}
        aria-label={t("nav.label")}
        data-nav-energized={energized ? "true" : "false"}
        onPointerDown={handlePointerDown}
        onPointerEnter={(event) => {
          if (event.pointerType !== "touch") energize();
        }}
        onClickCapture={handleClickCapture}
        onDragStart={(event) => event.preventDefault()}
        onKeyDown={handleKeyDown}
        className="glass-nav nav-pill pointer-events-auto relative grid w-full touch-none grid-cols-5 rounded-full border p-1 select-none"
      >
        <span
          aria-hidden="true"
          data-nav-energy={energized ? "true" : "false"}
          className="pointer-events-none absolute top-1 bottom-1 left-1 z-0 w-[calc((100%-0.5rem)/5)]"
          style={{ transform: `translate3d(${(bubblePosition * 100).toFixed(3)}%, 0, 0)` }}
        >
          <span
            data-active={energized ? "true" : "false"}
            className="nav-energy-core absolute inset-0 rounded-full"
          />
        </span>
        <span
          aria-hidden="true"
          data-nav-bubble="true"
          data-dragging={dragging ? "true" : "false"}
          className="nav-bubble pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/5)] rounded-full"
          style={{ transform: `translate3d(${(bubblePosition * 100).toFixed(3)}%, 0, 0)` }}
        />
        {ITEMS.map(({ href, label, Icon, badge }, index) => {
          const active = index === activeIndex;
          const unread =
            badge === "notifications"
              ? notificationUnread
              : badge === "chats"
                ? chatUnread
                : 0;
          const hasUnread = Boolean(badge) && unread > 0;
          const badgeText = unread > 99 ? "99+" : String(unread);
          const ariaLabel = hasUnread
            ? t(
                badge === "chats" ? "nav.chatsUnreadAria" : "nav.notificationsUnreadAria",
                { count: unread },
              )
            : t(label);
          return (
            <Link
              key={href}
              href={href}
              draggable={false}
              data-nav-index={index}
              aria-current={active ? "page" : undefined}
              aria-label={ariaLabel}
              className={cn(
                "nav-tab press relative z-10 flex min-h-[48px] min-w-0 items-center justify-center rounded-full",
                active ? "text-primary-foreground" : "text-muted",
              )}
            >
              <span
                className={cn(
                  "relative flex h-6 w-6 items-center justify-center",
                  energized && "nav-icon-energized",
                )}
              >
                <Icon className="h-[23px] w-[23px]" strokeWidth={active ? 2.1 : 1.8} />
                {hasUnread ? (
                  <span
                    data-unread-badge={badge}
                    aria-hidden="true"
                    className={cn(
                      "absolute -top-1.5 -right-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] leading-none font-bold",
                      badge === "chats"
                        ? active
                          ? "bg-primary-foreground text-primary"
                          : "bg-primary text-primary-foreground"
                        : "bg-danger text-danger-foreground",
                    )}
                  >
                    {badgeText}
                  </span>
                ) : null}
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
