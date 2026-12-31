"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { useE2ee } from "@/components/e2ee/e2ee-provider";
import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import {
  CheckIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  KeyIcon,
  LockIcon,
  ShieldIcon,
  UnlockIcon,
} from "@/components/ui/icons";
import { e2eeErrorKey } from "@/lib/chat/e2ee";
import { cn } from "@/lib/cn";
import { isE2eeError } from "@/lib/e2ee/errors";
import { t } from "@/lib/i18n";

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
  } catch {
    return "";
  }
}

function Card({
  title,
  children,
  className,
}: {
  title?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "glass-panel rounded-2xl border border-glass-border p-4",
        className,
      )}
    >
      {title ? (
        <h2 className="mb-2 text-sm font-semibold tracking-tight text-foreground">{title}</h2>
      ) : null}
      {children}
    </section>
  );
}

function LoadingSkeleton() {
  return (
    <div
      data-encryption-loading="true"
      role="status"
      aria-label={t("encryption.statusLoading")}
      className="flex flex-col gap-4"
    >
      <div className="glass-panel animate-pulse rounded-2xl border border-glass-border p-4 motion-reduce:animate-none">
        <div className="h-4 w-1/2 rounded-full bg-surface" />
        <div className="mt-3 h-3 w-full rounded-full bg-surface" />
        <div className="mt-2 h-3 w-4/5 rounded-full bg-surface" />
      </div>
      <div className="glass-panel animate-pulse rounded-2xl border border-glass-border p-4 motion-reduce:animate-none">
        <div className="h-4 w-1/3 rounded-full bg-surface" />
        <div className="mt-3 h-3 w-full rounded-full bg-surface" />
        <div className="mt-2 h-3 w-2/3 rounded-full bg-surface" />
      </div>
      <span className="sr-only">{t("encryption.statusLoading")}</span>
    </div>
  );
}

/**
 * /settings/encryption: device key status, enrolled device list, recovery code
 * reveal/copy, recovery-code restore for a new browser, and a destructive
 * reset flow. All state comes from E2eeProvider (never logs or exposes the
 * private key or backup plaintext).
 */
export function EncryptionSettingsScreen() {
  const e2ee = useE2ee();

  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const [code, setCode] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);
  const [recoveredJustFinished, setRecoveredJustFinished] = useState(false);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetJustFinished, setResetJustFinished] = useState(false);

  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function handleCopy(value: string) {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setCopyError(false);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 2000);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  }

  async function handleRecover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (recovering) return;
    setRecoverError(null);
    const trimmed = code.trim();
    if (!trimmed) {
      setRecoverError(t("e2ee.errorInvalidFormat"));
      return;
    }
    setRecovering(true);
    try {
      await e2ee.recover(trimmed);
      setCode("");
      setShowCode(true);
      setResetJustFinished(false);
      setRecoveredJustFinished(true);
    } catch (error) {
      setRecoverError(
        isE2eeError(error) ? t(e2eeErrorKey(error)) : t("e2ee.errorInvalidCode"),
      );
    } finally {
      setRecovering(false);
    }
  }

  async function handleReset() {
    if (resetting) return;
    setResetError(null);
    setResetting(true);
    try {
      await e2ee.reset();
      setResetOpen(false);
      setShowCode(false);
      setCopied(false);
      setCopyError(false);
      setRecoveredJustFinished(false);
      setResetJustFinished(true);
    } catch (error) {
      setResetError(
        isE2eeError(error) ? t(e2eeErrorKey(error)) : t("encryption.resetError"),
      );
    } finally {
      setResetting(false);
    }
  }

  async function handleRefresh() {
    if (refreshing) return;
    setRefreshError(null);
    setRefreshing(true);
    try {
      await e2ee.refresh();
    } catch {
      setRefreshError(t("encryption.refreshError"));
    } finally {
      setRefreshing(false);
    }
  }

  const status = e2ee.status;
  const identity = e2ee.identity;

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pt-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
      <Card>
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            <ShieldIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {t("encryption.introTitle")}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              {t("encryption.introBody")}
            </p>
          </div>
        </div>
        <h3 className="mt-4 text-xs font-semibold tracking-wide text-muted uppercase">
          {t("encryption.scopeTitle")}
        </h3>
        <ul className="mt-2 flex flex-col gap-2 text-sm leading-snug">
          <li className="flex items-start gap-2 text-foreground">
            <LockIcon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span>{t("encryption.scopeDirect")}</span>
          </li>
          <li className="flex items-start gap-2 text-muted">
            <UnlockIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t("encryption.scopePlain")}</span>
          </li>
        </ul>
      </Card>

      {status === "loading" ? <LoadingSkeleton /> : null}

      {status === "unavailable" ? (
        <Card title={t("encryption.statusUnavailableTitle")}>
          <p className="text-sm leading-relaxed text-muted">
            {t("encryption.statusUnavailableBody")}
          </p>
        </Card>
      ) : null}

      {status === "error" ? (
        <div data-encryption-status="error" className="flex flex-col gap-3">
          <Card title={t("encryption.statusErrorTitle")}>
            <p className="text-sm leading-relaxed text-muted">{t("e2ee.errorGeneric")}</p>
          </Card>
          <ActionButton
            variant="secondary"
            loading={refreshing}
            loadingText={t("encryption.retrying")}
            onClick={() => void handleRefresh()}
          >
            {t("encryption.retry")}
          </ActionButton>
          {refreshError ? <FormMessage tone="error">{refreshError}</FormMessage> : null}
        </div>
      ) : null}

      {status === "needs_recovery" || status === "revoked" ? (
        <div data-encryption-status={status} className="flex flex-col gap-4">
          <Card
            title={
              status === "needs_recovery"
                ? t("encryption.statusNeedsRecoveryTitle")
                : t("encryption.statusRevokedTitle")
            }
          >
            <p className="text-sm leading-relaxed text-muted">
              {status === "needs_recovery"
                ? t("encryption.statusNeedsRecoveryBody")
                : t("encryption.statusRevokedBody")}
            </p>
          </Card>

          <Card title={t("encryption.enterRecoveryTitle")}>
            <p className="text-sm leading-relaxed text-muted">
              {t("encryption.enterRecoveryBody")}
            </p>
            <form onSubmit={handleRecover} className="mt-3 flex flex-col gap-3">
              <label htmlFor="recovery-code-input" className="sr-only">
                {t("encryption.recoveryInputLabel")}
              </label>
              <textarea
                id="recovery-code-input"
                data-recovery-input="true"
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                  if (recoverError) setRecoverError(null);
                }}
                rows={2}
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                disabled={recovering}
                placeholder={t("encryption.recoveryInputPlaceholder")}
                className="glass-field w-full resize-none rounded-2xl border px-4 py-3 font-mono text-base leading-relaxed tracking-wide text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none disabled:opacity-60"
              />
              {recoverError ? <FormMessage tone="error">{recoverError}</FormMessage> : null}
              <ActionButton
                type="submit"
                loading={recovering}
                loadingText={t("encryption.recoverySubmitting")}
                disabled={!code.trim()}
              >
                {t("encryption.recoverySubmit")}
              </ActionButton>
            </form>
          </Card>
        </div>
      ) : null}

      {status === "ready" && identity ? (
        <div data-encryption-status="ready" className="flex flex-col gap-4">
          {resetJustFinished ? (
            <FormMessage tone="success">{t("encryption.resetSuccess")}</FormMessage>
          ) : recoveredJustFinished ? (
            <FormMessage tone="success">{t("encryption.recoverySuccess")}</FormMessage>
          ) : null}

          <Card>
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
                <LockIcon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p
                  data-encryption-ready="true"
                  className="text-sm font-semibold text-foreground"
                >
                  {t("encryption.statusReady")}
                </p>
                <p className="truncate text-xs leading-tight text-muted">
                  {t("encryption.thisDevice")} · {identity.label}
                </p>
              </div>
            </div>
          </Card>

          <Card title={t("encryption.recoveryTitle")}>
            <p className="text-sm leading-relaxed text-muted">
              {t("encryption.recoveryBody")}
            </p>
            <div
              data-recovery-code={showCode ? "visible" : "hidden"}
              className="mt-3 rounded-2xl border border-border bg-background/50 px-3 py-3"
            >
              <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">
                {t("encryption.recoveryLabel")}
              </p>
              <p
                data-recovery-code-value="true"
                className="mt-1 font-mono text-sm leading-relaxed break-all text-foreground select-all"
              >
                {showCode ? identity.recoveryCode : t("encryption.recoveryHidden")}
              </p>
            </div>
            {copyError ? (
              <FormMessage tone="error" className="mt-3">
                {t("encryption.recoveryCopyError")}
              </FormMessage>
            ) : null}
            <div className="mt-3 flex flex-col gap-2">
              <ActionButton
                variant="secondary"
                onClick={() => setShowCode((value) => !value)}
                aria-label={showCode ? t("encryption.recoveryHide") : t("encryption.recoveryShow")}
              >
                {showCode ? (
                  <EyeOffIcon className="h-5 w-5" />
                ) : (
                  <EyeIcon className="h-5 w-5" />
                )}
                {showCode ? t("encryption.recoveryHide") : t("encryption.recoveryShow")}
              </ActionButton>
              <ActionButton
                variant="secondary"
                data-copy-recovery="true"
                disabled={!showCode}
                onClick={() => void handleCopy(identity.recoveryCode)}
                aria-label={t("encryption.recoveryCopyAria")}
              >
                {copied ? <CheckIcon className="h-5 w-5" /> : <CopyIcon className="h-5 w-5" />}
                {copied ? t("encryption.recoveryCopied") : t("encryption.recoveryCopy")}
              </ActionButton>
            </div>
          </Card>

          <Card title={t("encryption.devicesTitle")}>
            <p className="mb-2 text-xs text-muted">
              {activeCountLabel(e2ee.devices.filter((device) => !device.revokedAt).length)}
            </p>
            <ul className="flex flex-col divide-y divide-border/60">
              {e2ee.devices.length === 0 ? (
                <li className="py-2 text-sm text-muted">{t("encryption.devicesEmpty")}</li>
              ) : (
                sortedDevices(e2ee.devices, identity.deviceId).map((device) => {
                  const isCurrent = device.deviceId === identity.deviceId;
                  const revoked = Boolean(device.revokedAt);
                  const enrolled = formatDate(device.createdAt);
                  return (
                    <li
                      key={device.deviceId}
                      data-device-id={device.deviceId}
                      data-device-current={isCurrent ? "true" : "false"}
                      data-device-revoked={revoked ? "true" : "false"}
                      className="flex items-center gap-3 py-2.5"
                    >
                      <span
                        className={cn(
                          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                          revoked
                            ? "bg-surface text-muted"
                            : "bg-primary/15 text-primary",
                        )}
                      >
                        <KeyIcon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {device.label}
                          </span>
                          {isCurrent ? (
                            <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                              {t("encryption.currentDevice")}
                            </span>
                          ) : null}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {revoked
                            ? t("encryption.deviceRevoked")
                            : enrolled
                              ? t("encryption.deviceEnrolled", { date: enrolled })
                              : ""}
                        </span>
                      </span>
                    </li>
                  );
                })
              )}
            </ul>
            {refreshError ? (
              <FormMessage tone="error" className="mt-3">
                {refreshError}
              </FormMessage>
            ) : null}
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              className="press mt-2 inline-flex h-11 items-center rounded-full px-3 text-sm font-medium text-primary hover:bg-surface disabled:opacity-60"
            >
              {refreshing ? t("encryption.refreshing") : t("encryption.refresh")}
            </button>
          </Card>

          <Card title={t("encryption.backupTitle")}>
            <p className="text-sm leading-relaxed text-muted">
              {e2ee.backup
                ? t("encryption.backupReady")
                : t("encryption.backupMissing")}
            </p>
            {e2ee.backup?.updatedAt ? (
              <p className="mt-1 text-xs text-muted">
                {t("encryption.backupUpdated", { date: formatDate(e2ee.backup.updatedAt) })}
              </p>
            ) : null}
          </Card>
        </div>
      ) : null}

      {status === "ready" || status === "needs_recovery" || status === "revoked" ? (
        <Card title={t("encryption.resetTitle")}>
          <p className="text-sm leading-relaxed text-muted">
            {status === "ready"
              ? t("encryption.resetReadyBody")
              : t("encryption.resetNeedsRecoveryBody")}
          </p>
          <ActionButton
            variant="danger"
            className="mt-3"
            data-reset-open="true"
            onClick={() => {
              setResetError(null);
              setResetOpen(true);
            }}
          >
            {t("encryption.resetButton")}
          </ActionButton>
        </Card>
      ) : null}

      <BottomSheet
        open={resetOpen}
        onClose={() => {
          if (!resetting) setResetOpen(false);
        }}
        title={t("encryption.resetConfirmTitle")}
        busy={resetting}
      >
        <div className="flex flex-col gap-3 pb-2">
          <p className="text-sm leading-relaxed text-muted">
            {t("encryption.resetConfirmBody")}
          </p>
          {resetError ? <FormMessage tone="error">{resetError}</FormMessage> : null}
          <ActionButton
            variant="danger"
            data-reset-confirm="true"
            loading={resetting}
            loadingText={t("encryption.resetSubmitting")}
            onClick={() => void handleReset()}
          >
            {t("encryption.resetConfirmAction")}
          </ActionButton>
          <ActionButton
            variant="secondary"
            data-reset-cancel="true"
            disabled={resetting}
            onClick={() => setResetOpen(false)}
          >
            {t("encryption.resetConfirmKeep")}
          </ActionButton>
        </div>
      </BottomSheet>
    </div>
  );
}

function activeCountLabel(count: number): string {
  return count === 1
    ? t("encryption.devicesCountOne")
    : t("encryption.devicesCount", { count });
}

function sortedDevices<T extends { deviceId: string; revokedAt: string | null }>(
  devices: T[],
  currentDeviceId: string,
): T[] {
  return devices.slice().sort((a, b) => {
    const aRank = a.deviceId === currentDeviceId ? 0 : a.revokedAt ? 2 : 1;
    const bRank = b.deviceId === currentDeviceId ? 0 : b.revokedAt ? 2 : 1;
    return aRank - bRank;
  });
}
