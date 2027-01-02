"use client";

import { useState, type FormEvent } from "react";

import { useE2ee } from "@/components/e2ee/e2ee-provider";
import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { e2eeErrorKey } from "@/lib/chat/e2ee";
import { isE2eeError } from "@/lib/e2ee/errors";
import { t } from "@/lib/i18n";

/**
 * /settings/encryption: a single on/off button with a short description and a
 * destructive reset (confirmed in a bottom sheet). Recovery code entry only
 * appears when turning encryption on requires restoring this browser's key.
 */
export function EncryptionSettingsScreen() {
  const e2ee = useE2ee();

  const [toggling, setToggling] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [code, setCode] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  const status = e2ee.status;
  const needsRestore = status === "needs_recovery" || status === "revoked";

  async function handleToggle() {
    if (toggling || recovering || resetting) return;
    setToggleError(null);
    setStatusMessage(null);

    if (e2ee.enabled) {
      setToggling(true);
      try {
        await e2ee.setEnabled(false);
        setStatusMessage(t("encryption.offSuccess"));
      } catch {
        setToggleError(t("encryption.toggleError"));
      } finally {
        setToggling(false);
      }
      return;
    }

    if (needsRestore) {
      setCode("");
      setRecoverError(null);
      setRecoveryOpen(true);
      return;
    }
    if (status !== "ready") {
      setToggleError(t("encryption.toggleError"));
      return;
    }

    setToggling(true);
    try {
      await e2ee.setEnabled(true);
      setStatusMessage(t("encryption.onSuccess"));
    } catch {
      setToggleError(t("encryption.toggleError"));
    } finally {
      setToggling(false);
    }
  }

  function openRecovery() {
    setCode("");
    setRecoverError(null);
    setRecoveryOpen(true);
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
      await e2ee.setEnabled(true);
      setCode("");
      setRecoveryOpen(false);
      setToggleError(null);
      setStatusMessage(t("encryption.onSuccess"));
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
      await e2ee.setEnabled(true);
      setResetOpen(false);
      setToggleError(null);
      setStatusMessage(t("encryption.resetSuccess"));
    } catch (error) {
      setResetError(isE2eeError(error) ? t(e2eeErrorKey(error)) : t("encryption.resetError"));
    } finally {
      setResetting(false);
    }
  }

  async function handleRetry() {
    if (retrying) return;
    setRetryError(null);
    setRetrying(true);
    try {
      await e2ee.refresh();
    } catch {
      setRetryError(t("encryption.toggleError"));
    } finally {
      setRetrying(false);
    }
  }

  const toggleLabel = toggling
    ? e2ee.enabled
      ? t("encryption.turningOff")
      : t("encryption.turningOn")
    : e2ee.enabled
      ? t("encryption.turnOff")
      : t("encryption.turnOn");

  return (
    <div
      data-encryption-status={status}
      className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3 px-4 pt-5 pb-[calc(2.5rem+env(safe-area-inset-bottom))]"
    >
      <section className="glass-panel rounded-2xl border border-glass-border p-5">
        <p className="text-[15px] leading-relaxed text-foreground">
          {t("encryption.description")}
        </p>

        {status === "loading" ? (
          <div
            data-encryption-loading="true"
            role="status"
            aria-label={t("encryption.checking")}
            className="mt-5 flex flex-col gap-3"
          >
            <div className="h-12 w-full animate-pulse rounded-full bg-surface motion-reduce:animate-none" />
            <span className="sr-only">{t("encryption.checking")}</span>
          </div>
        ) : status === "unavailable" ? (
          <div className="mt-4 flex flex-col gap-2">
            <ActionButton disabled>{t("encryption.unavailableButton")}</ActionButton>
            <p className="text-sm leading-relaxed text-muted">
              {t("encryption.unavailableBody")}
            </p>
          </div>
        ) : status === "error" ? (
          <div className="mt-4 flex flex-col gap-3">
            <ActionButton
              variant="secondary"
              loading={retrying}
              loadingText={t("encryption.checking")}
              onClick={() => void handleRetry()}
            >
              {t("encryption.retry")}
            </ActionButton>
            <FormMessage tone="error">{retryError ?? t("encryption.statusError")}</FormMessage>
          </div>
        ) : (
          <div className="mt-5 flex flex-col gap-3">
            <ActionButton
              data-encryption-toggle="true"
              data-encryption-enabled={e2ee.enabled ? "true" : "false"}
              variant={e2ee.enabled ? "secondary" : "primary"}
              loading={toggling}
              loadingText={toggleLabel}
              onClick={() => void handleToggle()}
            >
              {toggleLabel}
            </ActionButton>
            {needsRestore ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm leading-relaxed text-muted">
                  {t("encryption.restoreHint")}
                </p>
                <button
                  type="button"
                  onClick={openRecovery}
                  className="press inline-flex h-11 items-center justify-center self-start rounded-full px-3 text-sm font-semibold text-primary hover:bg-surface"
                >
                  {t("encryption.restoreLink")}
                </button>
              </div>
            ) : null}
            {toggleError ? <FormMessage tone="error">{toggleError}</FormMessage> : null}
          </div>
        )}

        {statusMessage && !toggling ? (
          <FormMessage tone="success" className="mt-3">
            {statusMessage}
          </FormMessage>
        ) : null}
      </section>

      <section
        data-encryption-trust="true"
        aria-labelledby="encryption-trust-title"
        className="glass-panel rounded-2xl border border-glass-border p-5"
      >
        <h2
          id="encryption-trust-title"
          className="text-[15px] font-semibold tracking-tight text-foreground"
        >
          {t("encryption.trustTitle")}
        </h2>
        <ul className="mt-3 flex flex-col gap-3 text-sm leading-relaxed text-muted">
          <li>{t("encryption.trustDevice")}</li>
          <li>{t("encryption.trustServer")}</li>
          <li>{t("encryption.trustScope")}</li>
        </ul>
      </section>

      {status === "ready" || needsRestore ? (
        <button
          type="button"
          data-reset-open="true"
          onClick={() => {
            setResetError(null);
            setResetOpen(true);
          }}
          className="press inline-flex h-12 w-full items-center justify-center rounded-full px-4 text-sm font-semibold text-danger hover:bg-danger/10"
        >
          {t("encryption.resetButton")}
        </button>
      ) : null}

      <BottomSheet
        open={recoveryOpen}
        onClose={() => {
          if (!recovering) setRecoveryOpen(false);
        }}
        title={t("encryption.recoveryTitle")}
        busy={recovering}
      >
        <form onSubmit={handleRecover} className="flex flex-col gap-3 pb-2">
          <p className="text-sm leading-relaxed text-muted">{t("encryption.recoveryBody")}</p>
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
            data-recovery-submit="true"
            loading={recovering}
            loadingText={t("encryption.recoverySubmitting")}
            disabled={!code.trim()}
          >
            {t("encryption.recoverySubmit")}
          </ActionButton>
          <ActionButton
            variant="secondary"
            disabled={recovering}
            onClick={() => setRecoveryOpen(false)}
          >
            {t("encryption.resetConfirmKeep")}
          </ActionButton>
        </form>
      </BottomSheet>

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
