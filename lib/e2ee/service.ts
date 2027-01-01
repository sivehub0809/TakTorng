/**
 * High-level E2EE service: device directory reads, enrollment/backup RPCs,
 * device bootstrap (auto-enroll only when the account has no backup yet),
 * recovery-code restore, reset and message encrypt/decrypt with a small
 * in-memory decrypt cache.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  BACKUP_KDF,
  createRecoveryKey,
  decryptChatEnvelope,
  encryptChatEnvelope,
  generateDeviceKeyPair,
  isEncryptedBody,
  isValidPublicJwk,
  isUuid,
  unwrapKeyBackup,
  wrapKeyBackup,
  type BackupBlob,
  type DeviceKeyPair,
  type DeviceTarget,
  type PublicDeviceJwk,
  type WrappedBackup,
} from "./crypto";
import { parseRecoveryCode, encodeRecoveryCode } from "./encoding";
import { E2eeError } from "./errors";
import {
  createStoredIdentity,
  deleteLocalIdentity,
  deviceLabel,
  loadLocalIdentity,
  saveLocalIdentity,
  type StoredIdentity,
} from "./identity";

export type E2eeStatus = "loading" | "ready" | "needs_recovery" | "revoked" | "error" | "unavailable";

export interface ChatDevice {
  userId: string;
  deviceId: string;
  label: string;
  publicKeyJwk: PublicDeviceJwk;
  createdAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
}

export interface E2eeBackupMeta {
  deviceId: string;
  updatedAt: string;
}

export interface E2eeBootstrap {
  status: "ready" | "needs_recovery" | "revoked";
  identity: StoredIdentity | null;
  devices: ChatDevice[];
  backup: E2eeBackupMeta | null;
}

export interface DecryptResult {
  ok: boolean;
  text: string;
}

interface DeviceRow {
  user_id: string;
  device_id: string;
  label: string | null;
  public_key_jwk: unknown;
  created_at: string;
  last_seen_at: string;
  revoked_at: string | null;
}

interface BackupRow {
  user_id: string;
  device_id: string;
  kdf: string;
  salt: string;
  iv: string;
  ct: string;
  updated_at: string;
}

const DECRYPT_CACHE_MAX = 600;
const decryptCache = new Map<string, DecryptResult>();
const decryptInflight = new Map<string, Promise<DecryptResult>>();
const bootstrapInflight = new Map<string, Promise<E2eeBootstrap>>();
let decryptGeneration = 0;

export function clearDecryptCache(): void {
  decryptGeneration += 1;
  decryptCache.clear();
  decryptInflight.clear();
}

function cacheDecrypt(key: string, value: DecryptResult): void {
  if (decryptCache.size >= DECRYPT_CACHE_MAX) {
    const oldest = decryptCache.keys().next().value;
    if (oldest !== undefined) decryptCache.delete(oldest);
  }
  decryptCache.set(key, value);
}

function mapDeviceRow(row: DeviceRow): ChatDevice | null {
  if (!isUuid(row.user_id) || !isUuid(row.device_id) || !isValidPublicJwk(row.public_key_jwk)) {
    return null;
  }
  return {
    userId: row.user_id,
    deviceId: row.device_id,
    label: (row.label ?? "Browser").trim().slice(0, 80) || "Browser",
    publicKeyJwk: {
      kty: "EC",
      crv: "P-256",
      x: row.public_key_jwk.x,
      y: row.public_key_jwk.y,
    },
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    revokedAt: row.revoked_at,
  };
}

function backupMeta(row: BackupRow | null): E2eeBackupMeta | null {
  if (!row) return null;
  return { deviceId: row.device_id, updatedAt: row.updated_at };
}

function networkError(message: string): E2eeError {
  return new E2eeError("network", message);
}

async function fetchOwnDeviceRows(supabase: SupabaseClient, userId: string): Promise<DeviceRow[]> {
  const { data, error } = await supabase
    .from("chat_devices")
    .select("user_id, device_id, label, public_key_jwk, created_at, last_seen_at, revoked_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw networkError(error.message ?? "Could not load devices");
  return (Array.isArray(data) ? data : []) as DeviceRow[];
}

async function fetchOwnDevices(supabase: SupabaseClient, userId: string): Promise<ChatDevice[]> {
  const rows = await fetchOwnDeviceRows(supabase, userId);
  const devices: ChatDevice[] = [];
  for (const row of rows) {
    const mapped = mapDeviceRow(row);
    if (mapped) devices.push(mapped);
  }
  return devices;
}

async function fetchOwnBackupRow(
  supabase: SupabaseClient,
  userId: string,
): Promise<BackupRow | null> {
  const { data, error } = await supabase
    .from("chat_key_backups")
    .select("user_id, device_id, kdf, salt, iv, ct, updated_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw networkError(error.message ?? "Could not load key backup");
  return (data as BackupRow | null) ?? null;
}

async function enrollDeviceRaw(
  supabase: SupabaseClient,
  deviceId: string,
  publicKeyJwk: PublicDeviceJwk,
  label: string,
): Promise<void> {
  const { error } = await supabase.rpc("enroll_chat_device", {
    p_device_id: deviceId,
    p_public_key_jwk: {
      kty: "EC",
      crv: "P-256",
      x: publicKeyJwk.x,
      y: publicKeyJwk.y,
    },
    p_label: label.slice(0, 80),
  });
  if (error) throw networkError(error.message ?? "Could not enroll device");
}

async function revokeDeviceRaw(
  supabase: SupabaseClient,
  deviceId: string,
): Promise<void> {
  try {
    await supabase.rpc("revoke_chat_device", { p_device_id: deviceId });
  } catch {
    // Best effort cleanup of a device that could not be backed up.
  }
}

async function saveBackupForIdentity(
  supabase: SupabaseClient,
  identity: StoredIdentity,
): Promise<boolean> {
  const recoveryBytes = parseRecoveryCode(identity.recoveryCode);
  if (!recoveryBytes) throw new E2eeError("invalid_code_format");
  const blob: BackupBlob = {
    v: 1,
    device_id: identity.deviceId,
    label: identity.label,
    public_key_jwk: identity.publicKeyJwk,
    private_key_jwk: identity.privateKeyJwk,
    created_at: identity.createdAt,
  };
  const wrapped: WrappedBackup = await wrapKeyBackup({
    userId: identity.userId,
    blob,
    recoveryBytes,
  });
  const { data, error } = await supabase.rpc("save_chat_key_backup", {
    p_device_id: identity.deviceId,
    p_kdf: wrapped.kdf,
    p_salt: wrapped.salt,
    p_iv: wrapped.iv,
    p_ct: wrapped.ct,
  });
  if (error) throw networkError(error.message ?? "Could not save key backup");
  return data === true;
}

async function localKeyMatchesBackup(
  userId: string,
  identity: StoredIdentity,
  backupRow: BackupRow,
): Promise<boolean> {
  const recoveryBytes = parseRecoveryCode(identity.recoveryCode);
  if (!recoveryBytes) return false;
  try {
    const blob = await unwrapKeyBackup({
      userId,
      recoveryBytes,
      backup: {
        kdf: backupRow.kdf as typeof BACKUP_KDF,
        salt: backupRow.salt,
        iv: backupRow.iv,
        ct: backupRow.ct,
      },
    });
    return (
      blob.public_key_jwk.x === identity.publicKeyJwk.x &&
      blob.public_key_jwk.y === identity.publicKeyJwk.y
    );
  } catch {
    return false;
  }
}

async function newFreshIdentity(userId: string): Promise<StoredIdentity> {
  const keyPair = await generateDeviceKeyPair();
  const recovery = createRecoveryKey();
  return createStoredIdentity({
    userId,
    keyPair,
    recoveryCode: recovery.code,
    deviceId: crypto.randomUUID(),
    recoveredFromDeviceId: null,
  });
}

async function runBootstrap(supabase: SupabaseClient, userId: string): Promise<E2eeBootstrap> {
  const local = await loadLocalIdentity(userId);
  const [deviceRows, backupRowInitial] = await Promise.all([
    fetchOwnDeviceRows(supabase, userId),
    fetchOwnBackupRow(supabase, userId),
  ]);
  let devices = deviceRows
    .map(mapDeviceRow)
    .filter((device): device is ChatDevice => device !== null);
  let backupRow = backupRowInitial;

  if (local) {
    const row = deviceRows.find((device) => device.device_id === local.deviceId);
    if (row?.revoked_at) {
      return {
        status: "revoked",
        identity: local,
        devices,
        backup: backupMeta(backupRow),
        };
    }
    if (!row) {
      // First enrollment was interrupted before the server row landed.
      try {
        await enrollDeviceRaw(supabase, local.deviceId, local.publicKeyJwk, local.label);
      } catch (error) {
        throw error;
      }
      devices = await fetchOwnDevices(supabase, userId);
    } else {
      // Refresh last_seen_at/label without blocking the ready state on a blip.
      void enrollDeviceRaw(supabase, local.deviceId, local.publicKeyJwk, local.label).catch(
        () => {},
      );
    }

    if (!backupRow) {
      const saved = await saveBackupForIdentity(supabase, local);
      if (!saved) {
        // Another device created the account backup first; never overwrite it.
        await revokeDeviceRaw(supabase, local.deviceId);
        await deleteLocalIdentity(userId);
        clearDecryptCache();
        const [nextDevices, nextBackup] = await Promise.all([
          fetchOwnDevices(supabase, userId),
          fetchOwnBackupRow(supabase, userId),
        ]);
        return {
          status: "needs_recovery",
          identity: null,
          devices: nextDevices,
          backup: backupMeta(nextBackup),
        };
      }
      backupRow = await fetchOwnBackupRow(supabase, userId);
    } else if (
      backupRow.device_id !== local.deviceId &&
      backupRow.device_id !== local.recoveredFromDeviceId
    ) {
      // This browser has a local key that did not create the account backup
      // (e.g. two browsers enrolled at the same time). Never present this
      // device's recovery code as the account backup code; discard the stray
      // identity and let the user restore the real backup or reset.
      const matches = await localKeyMatchesBackup(userId, local, backupRow);
      if (!matches) {
        await revokeDeviceRaw(supabase, local.deviceId);
        await deleteLocalIdentity(userId);
        clearDecryptCache();
        const [nextDevices, nextBackup] = await Promise.all([
          fetchOwnDevices(supabase, userId),
          fetchOwnBackupRow(supabase, userId),
        ]);
        return {
          status: "needs_recovery",
          identity: null,
          devices: nextDevices,
          backup: backupMeta(nextBackup),
        };
      }
    }

    return {
      status: "ready",
      identity: local,
      devices,
      backup: backupMeta(backupRow),
    };
  }

  if (backupRow) {
    // An account backup exists but this browser has no key: let the user enter
    // the recovery code or explicitly reset instead of silently replacing it.
    return {
      status: "needs_recovery",
      identity: null,
      devices,
      backup: backupMeta(backupRow),
    };
  }

  const identity = await newFreshIdentity(userId);
  await saveLocalIdentity(identity);
  clearDecryptCache();
  try {
    await enrollDeviceRaw(supabase, identity.deviceId, identity.publicKeyJwk, identity.label);
    const saved = await saveBackupForIdentity(supabase, identity);
    if (!saved) {
      await revokeDeviceRaw(supabase, identity.deviceId);
      await deleteLocalIdentity(userId);
      clearDecryptCache();
      const [nextDevices, nextBackup] = await Promise.all([
        fetchOwnDevices(supabase, userId),
        fetchOwnBackupRow(supabase, userId),
      ]);
      return {
        status: "needs_recovery",
        identity: null,
        devices: nextDevices,
        backup: backupMeta(nextBackup),
      };
    }
  } catch (error) {
    // Keep the local identity saved so the next bootstrap can finish enrolling
    // or creating the backup without losing the key.
    throw error;
  }

  const [nextDevices, nextBackup] = await Promise.all([
    fetchOwnDevices(supabase, userId),
    fetchOwnBackupRow(supabase, userId),
  ]);
  return {
    status: "ready",
    identity,
    devices: nextDevices,
    backup: backupMeta(nextBackup),
  };
}

/** Inspect local key + server devices/backup and auto-enroll a fresh account. */
export function bootstrapE2ee(
  supabase: SupabaseClient,
  userId: string,
): Promise<E2eeBootstrap> {
  const existing = bootstrapInflight.get(userId);
  if (existing) return existing;
  const promise: Promise<E2eeBootstrap> = runBootstrap(supabase, userId).finally(() => {
    if (bootstrapInflight.get(userId) === promise) bootstrapInflight.delete(userId);
  });
  bootstrapInflight.set(userId, promise);
  return promise;
}

/**
 * Re-run bootstrap after an identity was replaced (recovery/reset). Any
 * bootstrap that started before the replacement must not be reused, because it
 * inspected the old local identity / backup state.
 */
function freshBootstrap(supabase: SupabaseClient, userId: string): Promise<E2eeBootstrap> {
  bootstrapInflight.delete(userId);
  return bootstrapE2ee(supabase, userId);
}

/**
 * Restore the account's private key from a recovery code on this browser.
 * Registers a fresh device id carrying the recovered public key so the old
 * device's backup row stays owned by the original device (and restorable).
 */
export async function recoverIdentityWithCode(
  supabase: SupabaseClient,
  userId: string,
  rawCode: string,
): Promise<E2eeBootstrap> {
  const recoveryBytes = parseRecoveryCode(rawCode);
  if (!recoveryBytes) throw new E2eeError("invalid_code_format");

  const backupRow = await fetchOwnBackupRow(supabase, userId);
  if (!backupRow) throw new E2eeError("no_backup");

  const blob = await unwrapKeyBackup({
    userId,
    recoveryBytes,
    backup: {
      kdf: backupRow.kdf === BACKUP_KDF ? BACKUP_KDF : (backupRow.kdf as typeof BACKUP_KDF),
      salt: backupRow.salt,
      iv: backupRow.iv,
      ct: backupRow.ct,
    },
  });

  const newDeviceId = crypto.randomUUID();
  const label = deviceLabel();
  await enrollDeviceRaw(supabase, newDeviceId, blob.public_key_jwk, label);
  const keyPair: DeviceKeyPair = {
    publicKeyJwk: blob.public_key_jwk,
    privateKeyJwk: blob.private_key_jwk,
  };
  const identity = createStoredIdentity({
    userId,
    deviceId: newDeviceId,
    keyPair,
    recoveryCode: encodeRecoveryCode(recoveryBytes),
    label,
    recoveredFromDeviceId: blob.device_id,
    createdAt: blob.created_at,
  });
  try {
    await saveLocalIdentity(identity);
  } catch (error) {
    await revokeDeviceRaw(supabase, newDeviceId);
    throw error;
  }
  clearDecryptCache();
  return freshBootstrap(supabase, userId);
}

/**
 * Revoke every active device, delete the old backup, then enroll a brand-new
 * identity + recovery code for this browser.
 */
export async function resetIdentity(
  supabase: SupabaseClient,
  userId: string,
): Promise<E2eeBootstrap> {
  const { error } = await supabase.rpc("reset_chat_devices");
  if (error) throw networkError(error.message ?? "Could not reset encryption");
  // Drop the now-revoked local key before creating the replacement so an
  // interrupted reset can never leave the old key in place as "current".
  await deleteLocalIdentity(userId);
  clearDecryptCache();

  const identity = await newFreshIdentity(userId);
  await saveLocalIdentity(identity);
  try {
    await enrollDeviceRaw(supabase, identity.deviceId, identity.publicKeyJwk, identity.label);
    const saved = await saveBackupForIdentity(supabase, identity);
    if (!saved) {
      await revokeDeviceRaw(supabase, identity.deviceId);
      await deleteLocalIdentity(userId);
      clearDecryptCache();
      return freshBootstrap(supabase, userId);
    }
  } catch (err) {
    throw err;
  }
  clearDecryptCache();
  const [devices, backup] = await Promise.all([
    fetchOwnDevices(supabase, userId),
    fetchOwnBackupRow(supabase, userId),
  ]);
  return {
    status: "ready",
    identity,
    devices,
    backup: backupMeta(backup),
  };
}

async function fetchActiveDeviceTargets(
  supabase: SupabaseClient,
  userIds: string[],
): Promise<DeviceTarget[]> {
  const unique = Array.from(new Set(userIds.filter((id) => isUuid(id))));
  if (unique.length === 0) return [];
  const { data, error } = await supabase
    .from("chat_devices")
    .select("user_id, device_id, public_key_jwk, revoked_at")
    .in("user_id", unique)
    .is("revoked_at", null);
  if (error) throw networkError(error.message ?? "Could not load device keys");
  const targets: DeviceTarget[] = [];
  for (const item of (Array.isArray(data) ? data : []) as Array<{
    user_id?: unknown;
    device_id?: unknown;
    public_key_jwk?: unknown;
    revoked_at?: unknown;
  }>) {
    if (
      !isUuid(item.user_id) ||
      !isUuid(item.device_id) ||
      !isValidPublicJwk(item.public_key_jwk) ||
      item.revoked_at != null
    ) {
      continue;
    }
    targets.push({
      userId: item.user_id,
      deviceId: item.device_id,
      publicKeyJwk: {
        kty: "EC",
        crv: "P-256",
        x: item.public_key_jwk.x,
        y: item.public_key_jwk.y,
      },
    });
  }
  return targets;
}

/** Encrypt a direct-chat text body for all active devices of both members. */
export async function encryptTextForConversation(
  supabase: SupabaseClient,
  input: {
    meId: string;
    otherUserId: string;
    conversationId: string;
    plaintext: string;
    senderDeviceId: string;
  },
): Promise<string> {
  const targets = await fetchActiveDeviceTargets(supabase, [input.meId, input.otherUserId]);
  const senderActive = targets.some(
    (target) => target.userId === input.meId && target.deviceId === input.senderDeviceId,
  );
  if (!senderActive) throw new E2eeError("device_revoked");
  const recipientDevices = targets.filter((target) => target.userId === input.otherUserId);
  if (recipientDevices.length === 0) throw new E2eeError("recipient_not_ready");
  return encryptChatEnvelope({
    conversationId: input.conversationId,
    senderDeviceId: input.senderDeviceId,
    plaintext: input.plaintext,
    targets,
  });
}

/** Record plaintext we just produced ourselves so echo/refresh decrypts are free. */
export function primeDecryptCache(
  userId: string,
  conversationId: string,
  body: string,
  plaintext: string,
): void {
  if (!isEncryptedBody(body)) return;
  cacheDecrypt(`${userId}:${conversationId}:${body}`, { ok: true, text: plaintext });
}

/**
 * Decrypt a stored `te2ee1.` body with the local user's key. Results (including
 * failures) are cached per user/conversation/body until the key changes.
 */
export async function decryptEnvelopeForUser(
  userId: string,
  conversationId: string,
  body: string,
): Promise<DecryptResult> {
  if (!isEncryptedBody(body)) return { ok: false, text: "" };
  const cacheKey = `${userId}:${conversationId}:${body}`;
  const cached = decryptCache.get(cacheKey);
  if (cached) return cached;
  const inflight = decryptInflight.get(cacheKey);
  if (inflight) return inflight;

  const generation = decryptGeneration;
  const task = (async (): Promise<DecryptResult> => {
    let identity: StoredIdentity | null = null;
    try {
      identity = await loadLocalIdentity(userId);
    } catch {
      identity = null;
    }
    if (!identity) {
      // No key on this browser yet; do not cache, so recovery/bootstrap can retry.
      return { ok: false, text: "" };
    }
    const plaintext = await decryptChatEnvelope({
      body,
      conversationId,
      userId,
      privateKeyJwk: identity.privateKeyJwk,
    });
    const result: DecryptResult =
      plaintext !== null ? { ok: true, text: plaintext } : { ok: false, text: "" };
    if (generation === decryptGeneration) cacheDecrypt(cacheKey, result);
    return result;
  })().finally(() => {
    if (decryptInflight.get(cacheKey) === task) decryptInflight.delete(cacheKey);
  });
  decryptInflight.set(cacheKey, task);
  return task;
}
