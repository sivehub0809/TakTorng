/**
 * Local device identity storage: IndexedDB is the primary store, with a
 * localStorage mirror/fallback for browsers/contexts where IndexedDB fails.
 * Records are scoped by signed-in user id so accounts never share keys on the
 * same browser.
 */

import {
  isValidPrivateJwk,
  isValidPublicJwk,
  isUuid,
  keyPairsMatch,
  normalizePrivateJwk,
  normalizePublicJwk,
  type DeviceKeyPair,
  type PrivateDeviceJwk,
  type PublicDeviceJwk,
} from "./crypto";
import { canonicalRecoveryCode, encodeRecoveryCode, parseRecoveryCode } from "./encoding";
import { E2eeError } from "./errors";

const DB_NAME = "taktorng-e2ee";
const DB_VERSION = 1;
const STORE_NAME = "identities";
const LOCAL_STORAGE_PREFIX = "taktorng.e2ee.v1.";
const ENABLED_PREFERENCE_PREFIX = "taktorng.e2ee.enabled.v1.";

export interface StoredIdentity {
  version: 1;
  userId: string;
  deviceId: string;
  label: string;
  publicKeyJwk: PublicDeviceJwk;
  privateKeyJwk: PrivateDeviceJwk;
  /** Canonical grouped uppercase recovery code for this identity's backup. */
  recoveryCode: string;
  createdAt: string;
  savedAt: string;
  recoveredFromDeviceId: string | null;
}

const memoryCache = new Map<string, StoredIdentity | null>();

function storageKey(userId: string): string {
  return `${LOCAL_STORAGE_PREFIX}${userId}`;
}

function validateIdentity(value: unknown, userId: string): StoredIdentity | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    record.version !== 1 ||
    record.userId !== userId ||
    !isUuid(record.deviceId) ||
    typeof record.label !== "string" ||
    record.label.length < 1 ||
    record.label.length > 80 ||
    !isValidPublicJwk(record.publicKeyJwk) ||
    !isValidPrivateJwk(record.privateKeyJwk) ||
    !keyPairsMatch(record.publicKeyJwk, record.privateKeyJwk) ||
    typeof record.recoveryCode !== "string" ||
    typeof record.createdAt !== "string" ||
    typeof record.savedAt !== "string" ||
    (record.recoveredFromDeviceId !== null &&
      record.recoveredFromDeviceId !== undefined &&
      !isUuid(record.recoveredFromDeviceId))
  ) {
    return null;
  }
  const parsedCode = parseRecoveryCode(record.recoveryCode);
  if (!parsedCode) return null;
  return {
    version: 1,
    userId,
    deviceId: record.deviceId,
    label: record.label.trim().slice(0, 80),
    publicKeyJwk: normalizePublicJwk(record.publicKeyJwk),
    privateKeyJwk: normalizePrivateJwk(record.privateKeyJwk),
    recoveryCode: encodeRecoveryCode(parsedCode),
    createdAt: record.createdAt,
    savedAt: record.savedAt,
    recoveredFromDeviceId: (record.recoveredFromDeviceId as string | null | undefined) ?? null,
  };
}

function readLocalStorage(userId: string): StoredIdentity | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    return validateIdentity(JSON.parse(raw), userId);
  } catch {
    return null;
  }
}

function writeLocalStorage(identity: StoredIdentity): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(storageKey(identity.userId), JSON.stringify(identity));
    return true;
  } catch {
    return false;
  }
}

function removeLocalStorage(userId: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(storageKey(userId));
  } catch {
    // Best effort.
  }
}

function openIdentityDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "userId" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbGet(db: IDBDatabase, userId: string): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get(userId);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbPut(db: IDBDatabase, identity: StoredIdentity): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(identity);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function idbDelete(db: IDBDatabase, userId: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(userId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function pickNewest(candidates: Array<StoredIdentity | null>): StoredIdentity | null {
  let best: StoredIdentity | null = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!best || candidate.savedAt > best.savedAt) best = candidate;
  }
  return best;
}

/** Load the signed-in user's device identity from IndexedDB/localStorage. */
export async function loadLocalIdentity(userId: string): Promise<StoredIdentity | null> {
  if (!isUuid(userId)) return null;
  if (memoryCache.has(userId)) return memoryCache.get(userId) ?? null;

  const ls = readLocalStorage(userId);
  let idbValue: StoredIdentity | null = null;
  const db = await openIdentityDb();
  if (db) {
    try {
      idbValue = validateIdentity(await idbGet(db, userId), userId);
    } finally {
      db.close();
    }
  }
  const identity = pickNewest([idbValue, ls]);
  memoryCache.set(userId, identity);
  return identity;
}

/** Persist a new/updated device identity. Always updates the in-memory cache. */
export async function saveLocalIdentity(identity: StoredIdentity): Promise<void> {
  const validated = validateIdentity(identity, identity.userId);
  if (!validated) throw new E2eeError("storage_failed", "Invalid identity record");
  const stamped: StoredIdentity = { ...validated, savedAt: new Date().toISOString() };

  const wroteLocal = writeLocalStorage(stamped);
  let wroteIdb = false;
  const db = await openIdentityDb();
  if (db) {
    try {
      wroteIdb = await idbPut(db, stamped);
    } finally {
      db.close();
    }
  }
  if (!wroteLocal && !wroteIdb) {
    throw new E2eeError("storage_failed", "Could not persist the device key");
  }
  memoryCache.set(stamped.userId, stamped);
}

/** Remove the local identity after a reset/revoked-device cleanup. */
export async function deleteLocalIdentity(userId: string): Promise<void> {
  memoryCache.set(userId, null);
  removeLocalStorage(userId);
  const db = await openIdentityDb();
  if (db) {
    try {
      await idbDelete(db, userId);
    } finally {
      db.close();
    }
  }
}

/** Test helper: drop the in-memory identity cache. */
export function clearIdentityMemoryCache(): void {
  memoryCache.clear();
}

/**
 * Local per-user preference: when false, new direct text messages are sent as
 * plaintext. Keys and backups are kept so existing encrypted messages still
 * decrypt and enabling again is instant. Defaults to on.
 */
export function loadEncryptionEnabled(userId: string): boolean {
  if (!isUuid(userId)) return true;
  try {
    if (typeof localStorage === "undefined") return true;
    return localStorage.getItem(`${ENABLED_PREFERENCE_PREFIX}${userId}`) !== "0";
  } catch {
    return true;
  }
}

export function saveEncryptionEnabled(userId: string, enabled: boolean): void {
  if (!isUuid(userId)) return;
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(`${ENABLED_PREFERENCE_PREFIX}${userId}`, enabled ? "1" : "0");
  } catch {
    // Best effort; the preference falls back to the default (on) next load.
  }
}

/** Human-friendly device label (browser + platform), within the DB's 1..80 limit. */
export function deviceLabel(): string {
  if (typeof navigator === "undefined") return "Browser";
  const ua = navigator.userAgent || "";
  let browser = "";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\//.test(ua)) browser = "Opera";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Chrome\//.test(ua) && !/Chromium\//.test(ua)) browser = "Chrome";
  else if (/Chromium\//.test(ua)) browser = "Chromium";
  else if (/Safari\//.test(ua)) browser = "Safari";

  let platform = "";
  if (/Windows/i.test(ua)) platform = "Windows";
  else if (/Android/i.test(ua)) platform = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) platform = "iOS";
  else if (/Mac OS X|Macintosh/i.test(ua)) platform = "Mac";
  else if (/CrOS/i.test(ua)) platform = "ChromeOS";
  else if (/Linux/i.test(ua)) platform = "Linux";

  if (browser && platform) return `${browser} on ${platform}`.slice(0, 80);
  if (browser) return browser.slice(0, 80);
  if (platform) return `Browser on ${platform}`.slice(0, 80);
  return "Browser";
}

export function createStoredIdentity(input: {
  userId: string;
  keyPair: DeviceKeyPair;
  recoveryCode: string;
  deviceId: string;
  label?: string;
  recoveredFromDeviceId?: string | null;
  createdAt?: string;
}): StoredIdentity {
  const canonicalCode = canonicalRecoveryCode(input.recoveryCode);
  if (!canonicalCode) throw new E2eeError("invalid_code_format");
  const now = new Date().toISOString();
  return {
    version: 1,
    userId: input.userId,
    deviceId: input.deviceId,
    label: (input.label?.trim() || deviceLabel()).slice(0, 80),
    publicKeyJwk: normalizePublicJwk(input.keyPair.publicKeyJwk),
    privateKeyJwk: normalizePrivateJwk(input.keyPair.privateKeyJwk),
    recoveryCode: canonicalCode,
    createdAt: input.createdAt ?? now,
    savedAt: now,
    recoveredFromDeviceId: input.recoveredFromDeviceId ?? null,
  };
}
