"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { E2eeError, isE2eeError, type E2eeErrorCode } from "@/lib/e2ee/errors";
import { loadEncryptionEnabled, saveEncryptionEnabled } from "@/lib/e2ee/identity";
import {
  bootstrapE2ee,
  encryptTextForConversation,
  recoverIdentityWithCode,
  resetIdentity,
  type ChatDevice,
  type E2eeBackupMeta,
  type E2eeBootstrap,
  type E2eeStatus,
} from "@/lib/e2ee/service";
import { createClient } from "@/lib/supabase/client";

export interface E2eeIdentityInfo {
  deviceId: string;
  label: string;
  recoveryCode: string;
  createdAt: string;
  recoveredFromDeviceId: string | null;
}

interface E2eeContextValue {
  status: E2eeStatus;
  identity: E2eeIdentityInfo | null;
  devices: ChatDevice[];
  backup: E2eeBackupMeta | null;
  error: E2eeErrorCode | null;
  /** User preference: encrypt new direct text messages (default on). */
  enabled: boolean;
  /** Persist the local preference (on/off); keys are kept either way. */
  setEnabled: (next: boolean) => Promise<void>;
  /** Increments whenever keys become available/changed; consumers retry decrypts. */
  epoch: number;
  refresh: () => Promise<void>;
  recover: (code: string) => Promise<void>;
  reset: () => Promise<void>;
  encryptText: (input: {
    conversationId: string;
    otherUserId: string;
    plaintext: string;
  }) => Promise<string>;
}

const E2eeContext = createContext<E2eeContextValue | null>(null);

function cryptoAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof crypto !== "undefined" &&
    typeof crypto.subtle !== "undefined" &&
    typeof crypto.randomUUID === "function"
  );
}

function identityFromBootstrap(result: E2eeBootstrap): E2eeIdentityInfo | null {
  const identity = result.identity;
  if (!identity) return null;
  return {
    deviceId: identity.deviceId,
    label: identity.label,
    recoveryCode: identity.recoveryCode,
    createdAt: identity.createdAt,
    recoveredFromDeviceId: identity.recoveredFromDeviceId,
  };
}

interface E2eeProviderProps {
  userId: string | null;
  children: ReactNode;
}

/**
 * App-wide E2EE state: auto-enrolls this browser on first sign-in (unless an
 * account key backup already exists, in which case recovery or reset is
 * required), exposes own devices/backup metadata, and provides the encryption
 * helper used by direct-chat sends/edits. Never blocks rendering on failure;
 * screens show localized status/error states instead.
 */
export function E2eeProvider({ userId, children }: E2eeProviderProps) {
  const [status, setStatus] = useState<E2eeStatus>("loading");
  const [identity, setIdentity] = useState<E2eeIdentityInfo | null>(null);
  const [devices, setDevices] = useState<ChatDevice[]>([]);
  const [backup, setBackup] = useState<E2eeBackupMeta | null>(null);
  const [error, setError] = useState<E2eeErrorCode | null>(null);
  const [enabled, setEnabledState] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const lastReadyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setEnabledState(userId ? loadEncryptionEnabled(userId) : true);
  }, [userId]);

  const setEnabled = useCallback(
    async (next: boolean) => {
      if (!userId) return;
      saveEncryptionEnabled(userId, next);
      setEnabledState(next);
    },
    [userId],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyBootstrap = useCallback((result: E2eeBootstrap) => {
    setIdentity(identityFromBootstrap(result));
    setDevices(result.devices);
    setBackup(result.backup);
    setStatus(result.status);
    setError(null);
    const readyKey =
      result.status === "ready" && result.identity
        ? `${result.identity.deviceId}:${result.identity.recoveryCode}`
        : null;
    if (readyKey !== lastReadyKeyRef.current) {
      lastReadyKeyRef.current = readyKey;
      if (readyKey) setEpoch((value) => value + 1);
    }
  }, []);

  const load = useCallback(
    async (showLoading: boolean) => {
      const seq = ++requestSeqRef.current;
      setError(null);
      if (!userId) {
        if (mountedRef.current) {
          setIdentity(null);
          setDevices([]);
          setBackup(null);
          setStatus("unavailable");
        }
        return;
      }
      if (!cryptoAvailable()) {
        if (mountedRef.current) setStatus("unavailable");
        return;
      }
      if (showLoading) setStatus("loading");
      try {
        const result = await bootstrapE2ee(createClient(), userId);
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        applyBootstrap(result);
      } catch (err) {
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        setStatus("error");
        setError(isE2eeError(err) ? err.code : "crypto_failed");
      }
    },
    [applyBootstrap, userId],
  );

  useEffect(() => {
    setIdentity(null);
    setDevices([]);
    setBackup(null);
    void load(true);
  }, [load]);

  const refresh = useCallback(async () => {
    await load(status !== "ready");
  }, [load, status]);

  const recover = useCallback(
    async (code: string) => {
      if (!userId) throw new E2eeError("not_ready");
      const seq = ++requestSeqRef.current;
      const result = await recoverIdentityWithCode(createClient(), userId, code);
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      applyBootstrap(result);
    },
    [applyBootstrap, userId],
  );

  const reset = useCallback(async () => {
    if (!userId) throw new E2eeError("not_ready");
    const seq = ++requestSeqRef.current;
    const result = await resetIdentity(createClient(), userId);
    if (!mountedRef.current || seq !== requestSeqRef.current) return;
    applyBootstrap(result);
  }, [applyBootstrap, userId]);

  const encryptText = useCallback(
    async (input: { conversationId: string; otherUserId: string; plaintext: string }) => {
      if (!userId || status !== "ready" || !identity) {
        throw new E2eeError(status === "revoked" ? "device_revoked" : "not_ready");
      }
      return encryptTextForConversation(createClient(), {
        meId: userId,
        otherUserId: input.otherUserId,
        conversationId: input.conversationId,
        plaintext: input.plaintext,
        senderDeviceId: identity.deviceId,
      });
    },
    [identity, status, userId],
  );

  const value = useMemo<E2eeContextValue>(
    () => ({
      status,
      identity,
      devices,
      backup,
      error,
      enabled,
      setEnabled,
      epoch,
      refresh,
      recover,
      reset,
      encryptText,
    }),
    [
      backup,
      devices,
      enabled,
      encryptText,
      epoch,
      error,
      identity,
      recover,
      refresh,
      reset,
      setEnabled,
      status,
    ],
  );

  return <E2eeContext.Provider value={value}>{children}</E2eeContext.Provider>;
}

export function useE2ee(): E2eeContextValue {
  const context = useContext(E2eeContext);
  if (!context) {
    throw new Error("useE2ee must be used inside E2eeProvider");
  }
  return context;
}
