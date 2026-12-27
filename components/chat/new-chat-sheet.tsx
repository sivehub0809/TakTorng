"use client";

import { useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { CheckIcon, ChevronRightIcon, SearchIcon, XIcon } from "@/components/ui/icons";
import { createGroupChat, getOrCreateDm } from "@/lib/chat/actions";
import { CHAT_GROUP_TITLE_MAX } from "@/lib/chat/constants";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { searchPeople } from "@/lib/social/query";
import type { SocialUser } from "@/lib/social/types";
import { createClient } from "@/lib/supabase/client";

interface NewChatSheetProps {
  open: boolean;
  onClose: () => void;
  /** Called with the conversation id once get_or_create_dm resolves. */
  onOpenChat: (conversationId: string) => void;
}

function PeopleRowSkeleton() {
  return (
    <div aria-hidden="true">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="flex min-h-16 items-center gap-3 px-1 py-2.5">
          <div className="h-11 w-11 shrink-0 rounded-full bg-surface" />
          <div className="min-w-0 flex-1">
            <div className="h-3.5 w-28 rounded-full bg-surface" />
            <div className="mt-2 h-3 w-20 rounded-full bg-surface" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * "New chat" bottom sheet: debounced people search (empty query shows
 * suggestions, excluding the caller) reusing search_people. Picking a person
 * calls get_or_create_dm and opens that thread; the sheet has loading, empty,
 * error/retry and creating states, and stays inert while creating.
 */
export function NewChatSheet({ open, onClose, onOpenChat }: NewChatSheetProps) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [users, setUsers] = useState<SocialUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [mode, setMode] = useState<"direct" | "group">("direct");
  const [groupTitle, setGroupTitle] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);

  const requestRef = useRef(0);

  // Reset the sheet once it is closed (it stays mounted for the exit animation).
  useEffect(() => {
    if (open) return;
    requestRef.current += 1;
    setQuery("");
    setDebouncedQuery("");
    setUsers([]);
    setLoading(false);
    setFailed(false);
    setCreatingId(null);
    setCreateError(null);
    setMode("direct");
    setGroupTitle("");
    setSelectedIds([]);
    setCreatingGroup(false);
    setGroupError(null);
  }, [open]);

  // Debounce the search query (250ms); clearing applies immediately.
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed === "") {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  // Load suggestions on open or whenever the debounced query changes.
  useEffect(() => {
    if (!open) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setFailed(false);
    setUsers([]);
    setCreateError(null);

    void (async () => {
      try {
        const rows = await searchPeople(createClient(), debouncedQuery);
        if (requestId !== requestRef.current) return;
        setUsers(rows);
      } catch {
        if (requestId !== requestRef.current) return;
        setFailed(true);
      } finally {
        if (requestId === requestRef.current) setLoading(false);
      }
    })();
  }, [open, debouncedQuery, reloadKey]);

  function requestClose() {
    if (creatingId || creatingGroup) return;
    onClose();
  }

  function switchMode(next: "direct" | "group") {
    if (creatingId || creatingGroup || next === mode) return;
    setMode(next);
    setCreateError(null);
    setGroupError(null);
  }

  function toggleGroupUser(userId: string) {
    if (creatingGroup || creatingId) return;
    setGroupError(null);
    setSelectedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  }

  async function handlePick(user: SocialUser) {
    if (creatingId || creatingGroup || mode !== "direct") return;
    setCreatingId(user.id);
    setCreateError(null);
    try {
      const conversationId = await getOrCreateDm(createClient(), user.id);
      onOpenChat(conversationId);
    } catch {
      setCreatingId(null);
      setCreateError(t("chats.startError"));
    }
  }

  async function handleCreateGroup() {
    if (creatingGroup || creatingId) return;
    const trimmed = groupTitle.trim();
    if (trimmed.length === 0) {
      setGroupError(t("group.needName"));
      return;
    }
    if (selectedIds.length === 0) {
      setGroupError(t("group.needMembers"));
      return;
    }
    setCreatingGroup(true);
    setGroupError(null);
    try {
      const conversationId = await createGroupChat(createClient(), trimmed, selectedIds);
      onOpenChat(conversationId);
    } catch {
      setCreatingGroup(false);
      setGroupError(t("group.createError"));
    }
  }

  const heading =
    mode === "group"
      ? debouncedQuery === ""
        ? t("chats.newChatGroupSuggested")
        : t("chats.newChatGroupResults")
      : debouncedQuery === ""
        ? t("chats.newChatSuggested")
        : t("chats.newChatResults");
  const busy = creatingId !== null || creatingGroup;

  return (
    <BottomSheet
      open={open}
      onClose={requestClose}
      title={t("chats.newChatTitle")}
      busy={busy}
    >
      <div
        role="tablist"
        aria-label={t("chats.newChatModeAria")}
        className="glass-segment mb-3 grid grid-cols-2 gap-1 rounded-full p-1"
      >
        {(["direct", "group"] as const).map((value) => {
          const active = mode === value;
          return (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={active}
              data-new-chat-mode={value}
              onClick={() => switchMode(value)}
              disabled={busy}
              className={cn(
                "press flex h-11 items-center justify-center rounded-full text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50",
                active ? "glass-segment-active text-foreground" : "text-muted hover:text-foreground",
              )}
            >
              {value === "direct" ? t("chats.newChatDirectTab") : t("chats.newChatGroupTab")}
            </button>
          );
        })}
      </div>

      {mode === "group" ? (
        <div className="mb-3">
          <label htmlFor="new-chat-group-title" className="sr-only">
            {t("group.nameLabel")}
          </label>
          <input
            id="new-chat-group-title"
            type="text"
            value={groupTitle}
            onChange={(event) => {
              setGroupTitle(event.target.value);
              if (groupError) setGroupError(null);
            }}
            placeholder={t("group.namePlaceholder")}
            maxLength={CHAT_GROUP_TITLE_MAX}
            disabled={creatingGroup}
            autoComplete="off"
            enterKeyHint="next"
            className="glass-field h-12 w-full rounded-2xl border px-4 text-base text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none disabled:opacity-60"
          />
        </div>
      ) : null}

      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-muted" />
        <input
          id="new-chat-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={
            mode === "group"
              ? t("chats.newChatGroupSearchPlaceholder")
              : t("chats.newChatSearchPlaceholder")
          }
          aria-label={t("chats.newChatSearchLabel")}
          autoComplete="off"
          enterKeyHint="search"
          disabled={creatingGroup}
          className="glass-field h-12 w-full rounded-full border pr-12 pl-11 text-base text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none disabled:opacity-60"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery("")}
            disabled={creatingGroup}
            aria-label={t("chats.newChatClear")}
            className="press absolute top-1/2 right-1 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-foreground disabled:opacity-50"
          >
            <XIcon className="h-5 w-5" />
          </button>
        ) : null}
      </div>

      {mode === "direct" && createError ? (
        <FormMessage tone="error" className="mt-3">
          {createError}
        </FormMessage>
      ) : null}

      <h3 className="px-1 pt-4 pb-1 text-sm font-semibold text-muted">{heading}</h3>

      {loading ? (
        <div aria-busy="true">
          <span role="status" className="sr-only">
            {t("chats.newChatLoading")}
          </span>
          <PeopleRowSkeleton />
        </div>
      ) : failed ? (
        <div className="flex flex-col items-center px-4 py-8 text-center">
          <p className="text-sm text-muted">{t("chats.newChatLoadError")}</p>
          <div className="mt-4 w-full max-w-xs">
            <ActionButton
              variant="secondary"
              onClick={() => setReloadKey((value) => value + 1)}
            >
              {t("feed.retry")}
            </ActionButton>
          </div>
        </div>
      ) : users.length === 0 ? (
        <div className="flex flex-col items-center px-4 py-8 text-center">
          <p className="text-[15px] font-semibold text-foreground">
            {t("chats.newChatEmptyTitle")}
          </p>
          <p className="mt-1 text-sm text-muted">{t("chats.newChatEmptyBody")}</p>
        </div>
      ) : (
        <section aria-label={heading} className="flex flex-col">
          {users.map((user) => {
            const name = user.display_name || user.username;
            if (mode === "group") {
              const selected = selectedIds.includes(user.id);
              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => toggleGroupUser(user.id)}
                  disabled={busy}
                  aria-pressed={selected}
                  aria-label={t("group.addAria", { name })}
                  data-group-user={user.id}
                  className="press flex min-h-16 w-full items-center gap-3 border-b border-border/60 px-1 py-2.5 text-left hover:bg-surface/60 disabled:cursor-default disabled:opacity-60"
                >
                  <Avatar
                    username={user.username}
                    displayName={name}
                    avatarUrl={user.avatar_url}
                    size={44}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-foreground">
                      {name}
                    </span>
                    <span className="block truncate text-[13px] leading-snug text-muted">
                      {t("post.handle", { username: user.username })}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
                      selected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border text-transparent",
                    )}
                  >
                    <CheckIcon className="h-4 w-4" />
                  </span>
                </button>
              );
            }
            const creating = creatingId === user.id;
            return (
              <button
                key={user.id}
                type="button"
                onClick={() => void handlePick(user)}
                disabled={busy}
                aria-busy={creating || undefined}
                data-pick-user={user.id}
                className="press flex min-h-16 w-full items-center gap-3 border-b border-border/60 px-1 py-2.5 text-left hover:bg-surface/60 disabled:cursor-default disabled:opacity-60"
              >
                <Avatar
                  username={user.username}
                  displayName={name}
                  avatarUrl={user.avatar_url}
                  size={44}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-foreground">
                    {name}
                  </span>
                  <span className="block truncate text-[13px] leading-snug text-muted">
                    {t("post.handle", { username: user.username })}
                  </span>
                </span>
                {creating ? (
                  <span
                    aria-hidden="true"
                    className="mr-1 h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-muted border-t-transparent motion-reduce:hidden"
                  />
                ) : (
                  <ChevronRightIcon className="h-5 w-5 shrink-0 text-muted" />
                )}
              </button>
            );
          })}
        </section>
      )}

      {mode === "group" ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-border/60 pt-3">
          <p
            data-group-selected-count={selectedIds.length}
            className="px-1 text-sm font-medium text-muted"
          >
            {t("chats.newChatGroupSelected", { count: selectedIds.length })}
          </p>
          {groupError ? <FormMessage tone="error">{groupError}</FormMessage> : null}
          <ActionButton
            onClick={() => void handleCreateGroup()}
            loading={creatingGroup}
            loadingText={t("group.creating")}
            disabled={creatingId !== null}
            data-create-group="true"
          >
            {t("group.create")}
          </ActionButton>
        </div>
      ) : null}
    </BottomSheet>
  );
}
