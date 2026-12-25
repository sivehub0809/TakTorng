"use client";

import { useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { ChevronRightIcon, SearchIcon, XIcon } from "@/components/ui/icons";
import { getOrCreateDm } from "@/lib/chat/actions";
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
    if (creatingId) return;
    onClose();
  }

  async function handlePick(user: SocialUser) {
    if (creatingId) return;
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

  const heading =
    debouncedQuery === "" ? t("chats.newChatSuggested") : t("chats.newChatResults");

  return (
    <BottomSheet
      open={open}
      onClose={requestClose}
      title={t("chats.newChatTitle")}
      busy={creatingId !== null}
    >
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-muted" />
        <input
          id="new-chat-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("chats.newChatSearchPlaceholder")}
          aria-label={t("chats.newChatSearchLabel")}
          autoComplete="off"
          enterKeyHint="search"
          className="h-12 w-full rounded-full border border-field-border bg-surface pr-12 pl-11 text-base text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label={t("chats.newChatClear")}
            className="press absolute top-1/2 right-1 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-foreground"
          >
            <XIcon className="h-5 w-5" />
          </button>
        ) : null}
      </div>

      {createError ? (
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
            const creating = creatingId === user.id;
            return (
              <button
                key={user.id}
                type="button"
                onClick={() => void handlePick(user)}
                disabled={creatingId !== null}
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
    </BottomSheet>
  );
}
