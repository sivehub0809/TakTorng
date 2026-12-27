"use client";

import { useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { CheckIcon, SearchIcon } from "@/components/ui/icons";
import {
  addGroupMembers,
  leaveGroup,
  removeGroupMember,
  updateGroupTitle,
} from "@/lib/chat/actions";
import { CHAT_GROUP_MAX_MEMBERS, CHAT_GROUP_TITLE_MAX } from "@/lib/chat/constants";
import type { ChatMember, GroupRole } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { searchPeople } from "@/lib/social/query";
import type { SocialUser } from "@/lib/social/types";
import { createClient } from "@/lib/supabase/client";

interface GroupInfoSheetProps {
  open: boolean;
  onClose: () => void;
  conversationId: string;
  meId: string;
  title: string;
  avatarUrl: string | null;
  members: ChatMember[];
  myRole: GroupRole;
  /** Refresh the header and member list from the server after a change. */
  onRefresh: () => Promise<void> | void;
  /** Called with the new title as soon as a rename succeeds. */
  onTitleChange: (title: string) => void;
  /** Called after the caller leaves the group (the thread navigates away). */
  onLeft: () => void;
}

function Badge({ children }: { children: string }) {
  return (
    <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] leading-none font-semibold text-primary">
      {children}
    </span>
  );
}

function PeopleRowSkeleton() {
  return (
    <div aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <div key={index} className="flex min-h-16 items-center gap-3 px-1 py-2.5">
          <div className="h-10 w-10 shrink-0 rounded-full bg-surface" />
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
 * Group info bottom sheet: shows the group title and member list, lets the
 * owner rename the group, add people and remove members, and lets any member
 * leave. Every mutation shows a busy state and inline error; membership/title
 * changes made elsewhere arrive through the thread's live refresh.
 */
export function GroupInfoSheet({
  open,
  onClose,
  conversationId,
  meId,
  title,
  avatarUrl,
  members,
  myRole,
  onRefresh,
  onTitleChange,
  onLeft,
}: GroupInfoSheetProps) {
  const isOwner = myRole === "owner";

  const [renameValue, setRenameValue] = useState(title);
  const [savingRename, setSavingRename] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  const [addMode, setAddMode] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [debouncedAddQuery, setDebouncedAddQuery] = useState("");
  const [addUsers, setAddUsers] = useState<SocialUser[]>([]);
  const [addLoading, setAddLoading] = useState(false);
  const [addFailed, setAddFailed] = useState(false);
  const [addReloadKey, setAddReloadKey] = useState(0);
  const [selectedAdd, setSelectedAdd] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const addRequestRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset everything once the sheet closes (it stays mounted through the exit animation).
  useEffect(() => {
    if (open) return;
    addRequestRef.current += 1;
    setRenameValue(title);
    setSavingRename(false);
    setRenameError(null);
    setConfirmRemoveId(null);
    setRemovingId(null);
    setRemoveError(null);
    setConfirmLeave(false);
    setLeaving(false);
    setLeaveError(null);
    setAddMode(false);
    setAddQuery("");
    setDebouncedAddQuery("");
    setAddUsers([]);
    setAddLoading(false);
    setAddFailed(false);
    setSelectedAdd([]);
    setAdding(false);
    setAddError(null);
  }, [open, title]);

  // Keep the rename input in sync with the live group title unless mid-save.
  useEffect(() => {
    if (open && !savingRename) setRenameValue(title);
  }, [open, savingRename, title]);

  // Debounce the add-people search.
  useEffect(() => {
    if (!open || !addMode) return;
    const trimmed = addQuery.trim();
    if (trimmed === "") {
      setDebouncedAddQuery("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedAddQuery(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [open, addMode, addQuery]);

  // Load people to add whenever the add view opens or its query changes.
  useEffect(() => {
    if (!open || !addMode) return;
    const requestId = ++addRequestRef.current;
    setAddLoading(true);
    setAddFailed(false);
    setAddUsers([]);

    void (async () => {
      try {
        const rows = await searchPeople(createClient(), debouncedAddQuery);
        if (requestId !== addRequestRef.current) return;
        const existing = new Set(members.map((member) => member.user_id));
        existing.add(meId);
        setAddUsers(rows.filter((row) => !existing.has(row.id)));
      } catch {
        if (requestId !== addRequestRef.current) return;
        setAddFailed(true);
      } finally {
        if (requestId === addRequestRef.current) setAddLoading(false);
      }
    })();
  }, [open, addMode, debouncedAddQuery, addReloadKey, members, meId]);

  const busy = savingRename || removingId !== null || leaving || adding;

  function requestClose() {
    if (busy) return;
    onClose();
  }

  async function saveRename() {
    if (savingRename) return;
    const trimmed = renameValue.trim();
    if (trimmed.length === 0) {
      setRenameError(t("group.renameEmpty"));
      return;
    }
    if (trimmed.length > CHAT_GROUP_TITLE_MAX) {
      setRenameError(t("group.renameTooLong"));
      return;
    }
    if (trimmed === title) return;

    setSavingRename(true);
    setRenameError(null);
    try {
      await updateGroupTitle(createClient(), conversationId, trimmed);
      if (!mountedRef.current) return;
      onTitleChange(trimmed);
      setRenameValue(trimmed);
      await onRefresh();
    } catch {
      if (mountedRef.current) setRenameError(t("group.renameError"));
    } finally {
      if (mountedRef.current) setSavingRename(false);
    }
  }

  async function confirmRemove(member: ChatMember) {
    if (removingId) return;
    setRemovingId(member.user_id);
    setRemoveError(null);
    try {
      await removeGroupMember(createClient(), conversationId, member.user_id);
      if (!mountedRef.current) return;
      setConfirmRemoveId(null);
      await onRefresh();
    } catch {
      if (mountedRef.current) setRemoveError(t("group.removeError"));
    } finally {
      if (mountedRef.current) setRemovingId(null);
    }
  }

  async function confirmLeaveGroup() {
    if (leaving) return;
    setLeaving(true);
    setLeaveError(null);
    try {
      await leaveGroup(createClient(), conversationId);
      if (!mountedRef.current) return;
      onLeft();
    } catch {
      if (mountedRef.current) setLeaveError(t("group.leaveError"));
    } finally {
      if (mountedRef.current) setLeaving(false);
    }
  }

  function toggleAddUser(userId: string) {
    setAddError(null);
    setSelectedAdd((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  }

  function closeAddMode() {
    if (adding) return;
    setAddMode(false);
    setAddQuery("");
    setDebouncedAddQuery("");
    setSelectedAdd([]);
    setAddError(null);
  }

  async function submitAdd() {
    if (adding || selectedAdd.length === 0) return;
    setAdding(true);
    setAddError(null);
    try {
      await addGroupMembers(createClient(), conversationId, selectedAdd);
      if (!mountedRef.current) return;
      setAddMode(false);
      setAddQuery("");
      setDebouncedAddQuery("");
      setSelectedAdd([]);
      await onRefresh();
    } catch {
      if (mountedRef.current) setAddError(t("group.addError"));
    } finally {
      if (mountedRef.current) setAdding(false);
    }
  }

  const groupName = title || t("chat.groupFallbackName");
  const heading = debouncedAddQuery === "" ? t("chats.newChatGroupSuggested") : t("chats.newChatGroupResults");

  return (
    <BottomSheet open={open} onClose={requestClose} title={t("group.infoTitle")} busy={busy}>
      {addMode ? (
        <div data-group-add-view="true" className="flex flex-col pb-1">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-muted" />
            <input
              id="group-add-search"
              type="search"
              value={addQuery}
              onChange={(event) => setAddQuery(event.target.value)}
              placeholder={t("group.addSearchPlaceholder")}
              aria-label={t("group.addSearchLabel")}
              autoComplete="off"
              enterKeyHint="search"
              className="glass-field h-12 w-full rounded-full border pr-4 pl-11 text-base text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none"
            />
          </div>

          <p
            data-add-selected-count={selectedAdd.length}
            className="px-1 pt-3 pb-1 text-sm font-medium text-muted"
          >
            {t("group.addSelectedCount", { count: selectedAdd.length })}
          </p>

          {addError ? (
            <FormMessage tone="error" className="mb-2">
              {addError}
            </FormMessage>
          ) : null}

          <h3 className="px-1 pb-1 text-sm font-semibold text-muted">{heading}</h3>

          {addLoading ? (
            <div aria-busy="true">
              <span role="status" className="sr-only">
                {t("group.addSearchLoading")}
              </span>
              <PeopleRowSkeleton />
            </div>
          ) : addFailed ? (
            <div className="flex flex-col items-center px-4 py-8 text-center">
              <p className="text-sm text-muted">{t("group.addSearchError")}</p>
              <div className="mt-4 w-full max-w-xs">
                <ActionButton
                  variant="secondary"
                  onClick={() => setAddReloadKey((value) => value + 1)}
                >
                  {t("feed.retry")}
                </ActionButton>
              </div>
            </div>
          ) : addUsers.length === 0 ? (
            <div className="flex flex-col items-center px-4 py-8 text-center">
              <p className="text-[15px] font-semibold text-foreground">
                {t("group.addSearchEmptyTitle")}
              </p>
              <p className="mt-1 text-sm text-muted">{t("group.addSearchEmptyBody")}</p>
            </div>
          ) : (
            <section aria-label={heading} className="flex flex-col">
              {addUsers.map((user) => {
                const name = user.display_name || user.username;
                const selected = selectedAdd.includes(user.id);
                return (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => toggleAddUser(user.id)}
                    disabled={adding}
                    aria-pressed={selected}
                    aria-label={t("group.addAria", { name })}
                    data-add-user-candidate={user.id}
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
              })}
            </section>
          )}

          <div className="mt-4 flex gap-2">
            <div className="min-w-0 flex-1">
              <ActionButton variant="secondary" onClick={closeAddMode} disabled={adding}>
                {t("group.cancel")}
              </ActionButton>
            </div>
            <div className="min-w-0 flex-1">
              <ActionButton
                onClick={() => void submitAdd()}
                loading={adding}
                loadingText={t("group.adding")}
                disabled={selectedAdd.length === 0}
                data-add-members-submit="true"
              >
                {selectedAdd.length > 0
                  ? t("group.addSubmit", { count: selectedAdd.length })
                  : t("group.addPeople")}
              </ActionButton>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4 pb-1">
          <div className="flex flex-col items-center gap-2 px-2 text-center">
            <Avatar
              username={`group-${conversationId}`}
              displayName={groupName}
              avatarUrl={avatarUrl}
              size={64}
            />
            <h3 className="max-w-full truncate text-lg font-bold tracking-tight text-foreground">
              {groupName}
            </h3>
            <p className="text-sm text-muted" data-group-member-count={members.length}>
              {t(members.length === 1 ? "group.memberCountOne" : "group.memberCount", {
                count: members.length,
              })}
            </p>
          </div>

          {isOwner ? (
            <section aria-label={t("group.nameLabel")} className="flex flex-col gap-2">
              <label
                htmlFor="group-name-input"
                className="px-1 text-xs font-semibold tracking-wide text-muted uppercase"
              >
                {t("group.nameLabel")}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="group-name-input"
                  type="text"
                  value={renameValue}
                  onChange={(event) => {
                    setRenameValue(event.target.value);
                    if (renameError) setRenameError(null);
                  }}
                  maxLength={CHAT_GROUP_TITLE_MAX}
                  placeholder={t("group.namePlaceholder")}
                  disabled={savingRename}
                  autoComplete="off"
                  enterKeyHint="done"
                  className="glass-field h-12 min-w-0 flex-1 rounded-2xl border px-4 text-base text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => void saveRename()}
                  disabled={savingRename || renameValue.trim() === title}
                  aria-busy={savingRename || undefined}
                  data-group-rename-save="true"
                  className="press inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full glass-button px-4 text-sm font-semibold text-foreground hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingRename ? (
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:hidden"
                    />
                  ) : null}
                  {savingRename ? t("group.saving") : t("group.rename")}
                </button>
              </div>
              {renameError ? <FormMessage tone="error">{renameError}</FormMessage> : null}
            </section>
          ) : null}

          <section aria-label={t("group.membersHeading")} className="flex flex-col">
            <div className="flex items-center justify-between gap-2 px-1 pb-1">
              <h4 className="text-xs font-semibold tracking-wide text-muted uppercase">
                {t("group.membersHeading")}
              </h4>
              {isOwner && members.length < CHAT_GROUP_MAX_MEMBERS ? (
                <button
                  type="button"
                  onClick={() => {
                    setRemoveError(null);
                    setAddError(null);
                    setAddMode(true);
                  }}
                  data-group-add-open="true"
                  className="press inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-primary hover:bg-surface"
                >
                  {t("group.addPeople")}
                </button>
              ) : null}
            </div>

            {removeError ? (
              <FormMessage tone="error" className="mb-2">
                {removeError}
              </FormMessage>
            ) : null}

            <ul className="flex flex-col">
              {members.map((member) => {
                const memberName = member.display_name || member.username;
                const canRemove = isOwner && member.user_id !== meId;
                const confirming = confirmRemoveId === member.user_id;
                const removing = removingId === member.user_id;
                return (
                  <li
                    key={member.user_id}
                    data-group-member={member.user_id}
                    className="flex min-h-16 flex-col gap-2 border-b border-border/60 py-2"
                  >
                    <div className="flex items-center gap-3">
                      <Avatar
                        username={member.username}
                        displayName={memberName}
                        avatarUrl={member.avatar_url}
                        size={40}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[15px] font-semibold text-foreground">
                            {memberName}
                          </span>
                          {member.user_id === meId ? <Badge>{t("group.youBadge")}</Badge> : null}
                          {member.role === "owner" ? (
                            <Badge>{t("group.ownerBadge")}</Badge>
                          ) : null}
                        </div>
                        <span className="block truncate text-[13px] leading-snug text-muted">
                          {t("post.handle", { username: member.username })}
                        </span>
                      </div>
                      {canRemove && !confirming ? (
                        <button
                          type="button"
                          onClick={() => {
                            setRemoveError(null);
                            setConfirmRemoveId(member.user_id);
                          }}
                          disabled={removingId !== null}
                          aria-label={t("group.removeMemberAria", { name: memberName })}
                          data-remove-member={member.user_id}
                          className="press inline-flex h-11 shrink-0 items-center justify-center rounded-full px-3 text-sm font-semibold text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {t("group.removeMember")}
                        </button>
                      ) : null}
                    </div>

                    {confirming ? (
                      <div className="flex flex-col gap-2 rounded-2xl bg-danger/10 p-2">
                        <p className="text-sm leading-snug text-foreground">
                          {t("group.removeConfirm", { name: memberName })}
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(null)}
                            disabled={removing}
                            data-cancel-remove={member.user_id}
                            className="press inline-flex h-11 flex-1 items-center justify-center rounded-full glass-button px-4 text-sm font-semibold text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {t("group.removeConfirmCancel")}
                          </button>
                          <button
                            type="button"
                            onClick={() => void confirmRemove(member)}
                            disabled={removing}
                            aria-busy={removing || undefined}
                            data-confirm-remove={member.user_id}
                            className="press inline-flex h-11 flex-1 items-center justify-center rounded-full bg-danger px-4 text-sm font-semibold text-danger-foreground disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {removing
                              ? t("group.removing")
                              : t("group.removeConfirmAction")}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>

          {confirmLeave ? (
            <section
              data-leave-confirm="true"
              className="flex flex-col gap-3 rounded-2xl bg-danger/10 p-3"
            >
              <div className="flex flex-col gap-1">
                <h4 className="text-[15px] font-semibold text-foreground">
                  {t("group.leaveConfirmTitle")}
                </h4>
                <p className="text-sm leading-relaxed text-muted">{t("group.leaveConfirmBody")}</p>
                {isOwner ? (
                  <p className="text-sm leading-relaxed text-muted">{t("group.leaveOwnerHint")}</p>
                ) : null}
              </div>
              {leaveError ? <FormMessage tone="error">{leaveError}</FormMessage> : null}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmLeave(false);
                    setLeaveError(null);
                  }}
                  disabled={leaving}
                  data-cancel-leave="true"
                  className="press inline-flex h-11 flex-1 items-center justify-center rounded-full glass-button px-4 text-sm font-semibold text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {t("group.cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => void confirmLeaveGroup()}
                  disabled={leaving}
                  aria-busy={leaving || undefined}
                  data-confirm-leave="true"
                  className="press inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-danger px-4 text-sm font-semibold text-danger-foreground disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {leaving ? (
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:hidden"
                    />
                  ) : null}
                  {leaving ? t("group.leaving") : t("group.leaveConfirm")}
                </button>
              </div>
            </section>
          ) : (
            <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
              {leaveError ? <FormMessage tone="error">{leaveError}</FormMessage> : null}
              {isOwner ? (
                <p className="px-1 text-xs leading-relaxed text-muted">
                  {t("group.leaveOwnerHint")}
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setLeaveError(null);
                  setConfirmLeave(true);
                }}
                data-group-leave="true"
                className="press inline-flex h-12 w-full items-center justify-center rounded-full bg-danger/10 px-6 text-base font-semibold text-danger hover:bg-danger/15"
              >
                {t("group.leave")}
              </button>
            </div>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
