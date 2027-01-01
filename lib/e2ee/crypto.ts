/**
 * Phase 1 chat E2EE primitives (WebCrypto only, no external crypto deps):
 *   - Device identity: ECDH P-256 key pair.
 *   - Message body: per-message random 256-bit AES-GCM content key.
 *   - Key wrapping: ephemeral ECDH P-256 per recipient device + HKDF-SHA256
 *     (info bound to conversation, recipient user id and device id) + AES-GCM.
 *   - Recovery backup: account recovery key (32 random bytes) + HKDF-SHA256
 *     with a random salt + AES-GCM over the private device key JSON.
 *
 * Envelopes are byte-for-byte compatible with migration 20261230000000:
 *   `te2ee1.` + base64url(JSON), max 60000 chars.
 */

import {
  base64UrlToBytes,
  bytesToBase64Url,
  canonicalRecoveryCode,
  decodeRecoveryCode,
  encodeRecoveryCode,
  randomBytes,
  toArrayBuffer,
  utf8Decode,
  utf8Encode,
} from "./encoding";
import { E2eeError } from "./errors";

export const E2EE_VERSION = 1 as const;
export const E2EE_ENVELOPE_PREFIX = "te2ee1.";
export const E2EE_ENVELOPE_VERSION = 1 as const;
export const E2EE_ENVELOPE_ALG = "P256-HKDF-SHA256-A256GCM" as const;
export const E2EE_MAX_BODY_LENGTH = 60000;
export const E2EE_BODY_PATTERN = /^te2ee1[.][A-Za-z0-9_-]{8,59993}$/;
export const BACKUP_KDF = "HKDF-SHA256" as const;
export const RECOVERY_KEY_BYTES = 32;

const P256_COORDINATE_PATTERN = /^[A-Za-z0-9_-]{40,64}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PublicDeviceJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

export interface PrivateDeviceJwk extends PublicDeviceJwk {
  d: string;
}

export interface DeviceKeyPair {
  publicKeyJwk: PublicDeviceJwk;
  privateKeyJwk: PrivateDeviceJwk;
}

export interface DeviceTarget {
  userId: string;
  deviceId: string;
  publicKeyJwk: PublicDeviceJwk;
}

export interface WrappedKeyEntry {
  uid: string;
  did: string;
  epk: PublicDeviceJwk;
  iv: string;
  ct: string;
}

export interface MessageEnvelope {
  v: typeof E2EE_ENVELOPE_VERSION;
  alg: typeof E2EE_ENVELOPE_ALG;
  sid: string;
  iv: string;
  ct: string;
  keys: WrappedKeyEntry[];
}

export interface BackupBlob {
  v: 1;
  device_id: string;
  label: string;
  public_key_jwk: PublicDeviceJwk;
  private_key_jwk: PrivateDeviceJwk;
  created_at: string;
}

export interface WrappedBackup {
  kdf: typeof BACKUP_KDF;
  salt: string;
  iv: string;
  ct: string;
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function isValidPublicJwk(value: unknown): value is PublicDeviceJwk {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    record.kty === "EC" &&
    record.crv === "P-256" &&
    typeof record.x === "string" &&
    P256_COORDINATE_PATTERN.test(record.x) &&
    typeof record.y === "string" &&
    P256_COORDINATE_PATTERN.test(record.y) &&
    !("d" in record)
  );
}

export function isValidPrivateJwk(value: unknown): value is PrivateDeviceJwk {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    record.kty === "EC" &&
    record.crv === "P-256" &&
    typeof record.x === "string" &&
    P256_COORDINATE_PATTERN.test(record.x) &&
    typeof record.y === "string" &&
    P256_COORDINATE_PATTERN.test(record.y) &&
    typeof record.d === "string" &&
    P256_COORDINATE_PATTERN.test(record.d)
  );
}

/** Strip any extra JWK fields (key_ops/ext/alg) before sending/storing. */
export function normalizePublicJwk(jwk: PublicDeviceJwk): PublicDeviceJwk {
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
}

export function normalizePrivateJwk(jwk: PrivateDeviceJwk): PrivateDeviceJwk {
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d };
}

export function keyPairsMatch(
  publicKey: PublicDeviceJwk,
  privateKey: PrivateDeviceJwk,
): boolean {
  return (
    publicKey.kty === privateKey.kty &&
    publicKey.crv === privateKey.crv &&
    publicKey.x === privateKey.x &&
    publicKey.y === privateKey.y
  );
}

export function isEncryptedBody(body: string | null | undefined): boolean {
  return typeof body === "string" && body.startsWith(E2EE_ENVELOPE_PREFIX);
}

export async function generateDeviceKeyPair(): Promise<DeviceKeyPair> {
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;
  const exportedPublic = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const exportedPrivate = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (
    !isValidPublicJwk(exportedPublic) ||
    typeof exportedPrivate.d !== "string" ||
    !isValidPrivateJwk(exportedPrivate)
  ) {
    throw new E2eeError("crypto_failed", "Could not generate a device key");
  }
  return {
    publicKeyJwk: normalizePublicJwk(exportedPublic),
    privateKeyJwk: normalizePrivateJwk(exportedPrivate),
  };
}

async function importEcdhPublicKey(jwk: PublicDeviceJwk): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "jwk",
    { ...normalizePublicJwk(jwk), ext: true },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
}

const privateKeyCache = new Map<string, Promise<CryptoKey>>();

async function importEcdhPrivateKey(jwk: PrivateDeviceJwk): Promise<CryptoKey> {
  const normalized = normalizePrivateJwk(jwk);
  const cacheKey = `${normalized.x}.${normalized.y}.${normalized.d}`;
  const cached = privateKeyCache.get(cacheKey);
  if (cached) return cached;
  if (privateKeyCache.size >= 8) {
    const oldest = privateKeyCache.keys().next().value;
    if (oldest !== undefined) privateKeyCache.delete(oldest);
  }
  const imported = crypto.subtle
    .importKey(
      "jwk",
      { ...normalized, ext: true },
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    )
    .catch((error) => {
      privateKeyCache.delete(cacheKey);
      throw error;
    });
  privateKeyCache.set(cacheKey, imported);
  return imported;
}

async function deriveSharedSecret(
  privateKey: CryptoKey,
  publicKey: CryptoKey,
): Promise<Uint8Array> {
  const bits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: publicKey },
    privateKey,
    256,
  );
  return new Uint8Array(bits);
}

async function deriveAesKey(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
): Promise<CryptoKey> {
  const hkdfKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(ikm),
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: toArrayBuffer(salt),
      info: toArrayBuffer(info),
    },
    hkdfKey,
    256,
  );
  return crypto.subtle.importKey("raw", bits, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

async function aesGcmEncrypt(
  key: CryptoKey,
  iv: Uint8Array,
  plaintext: Uint8Array,
  additionalData: Uint8Array,
): Promise<Uint8Array> {
  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(additionalData),
    },
    key,
    toArrayBuffer(plaintext),
  );
  return new Uint8Array(encrypted);
}

async function aesGcmDecrypt(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  additionalData: Uint8Array,
): Promise<Uint8Array> {
  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(additionalData),
    },
    key,
    toArrayBuffer(ciphertext),
  );
  return new Uint8Array(decrypted);
}

function bodyAad(conversationId: string): Uint8Array {
  return utf8Encode(`te2ee1:msg:v1:${conversationId}`);
}

function wrapInfo(conversationId: string, userId: string, deviceId: string): Uint8Array {
  return utf8Encode(`te2ee1:wrap:v1:${conversationId}:${userId}:${deviceId}`);
}

const WRAP_SALT = utf8Encode("te2ee1:wrap:salt:v1");
const BACKUP_SALT_INFO = utf8Encode("te2ee1:backup:salt:v1");

function backupAad(userId: string): Uint8Array {
  return utf8Encode(`te2ee1:backup:v1:${userId}`);
}

/** Generate a 32-byte recovery key and its grouped uppercase code. */
export function createRecoveryKey(): { bytes: Uint8Array; code: string } {
  const bytes = randomBytes(RECOVERY_KEY_BYTES);
  return { bytes, code: encodeRecoveryCode(bytes) };
}

export function parseRecoveryCode(input: string): Uint8Array | null {
  return decodeRecoveryCode(input);
}

export function formatRecoveryCode(input: string): string | null {
  return canonicalRecoveryCode(input);
}

/**
 * Encrypt one plaintext chat body for every active device of both members.
 * A fresh content key and fresh ephemeral ECDH key per target are used.
 */
export async function encryptChatEnvelope(input: {
  conversationId: string;
  senderDeviceId: string;
  plaintext: string;
  targets: DeviceTarget[];
}): Promise<string> {
  const { conversationId, senderDeviceId, plaintext, targets } = input;
  if (!conversationId || !senderDeviceId) {
    throw new E2eeError("crypto_failed", "Missing conversation or device id");
  }
  if (targets.length === 0) throw new E2eeError("not_ready");
  for (const target of targets) {
    if (!isUuid(target.deviceId) || !isValidPublicJwk(target.publicKeyJwk)) {
      throw new E2eeError("crypto_failed", "Invalid recipient device key");
    }
  }

  try {
    const contentKey = randomBytes(32);
    const contentIv = randomBytes(12);
    const contentKeyHandle = await crypto.subtle.importKey(
      "raw",
      toArrayBuffer(contentKey),
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"],
    );
    const bodyCiphertext = await aesGcmEncrypt(
      contentKeyHandle,
      contentIv,
      utf8Encode(plaintext),
      bodyAad(conversationId),
    );

    const sortedTargets = targets
      .slice()
      .sort((a, b) =>
        a.userId === b.userId
          ? a.deviceId.localeCompare(b.deviceId)
          : a.userId.localeCompare(b.userId),
      );
    const keys: WrappedKeyEntry[] = await Promise.all(
      sortedTargets.map(async (target) => {
        const ephemeral = await generateDeviceKeyPair();
        const recipientPublic = await importEcdhPublicKey(target.publicKeyJwk);
        const ephemeralPrivate = await importEcdhPrivateKey(ephemeral.privateKeyJwk);
        const shared = await deriveSharedSecret(ephemeralPrivate, recipientPublic);
        const info = wrapInfo(conversationId, target.userId, target.deviceId);
        const wrapKey = await deriveAesKey(shared, WRAP_SALT, info);
        const wrapIv = randomBytes(12);
        const wrapped = await aesGcmEncrypt(wrapKey, wrapIv, contentKey, info);
        return {
          uid: target.userId,
          did: target.deviceId,
          epk: ephemeral.publicKeyJwk,
          iv: bytesToBase64Url(wrapIv),
          ct: bytesToBase64Url(wrapped),
        };
      }),
    );

    const envelope: MessageEnvelope = {
      v: E2EE_ENVELOPE_VERSION,
      alg: E2EE_ENVELOPE_ALG,
      sid: senderDeviceId,
      iv: bytesToBase64Url(contentIv),
      ct: bytesToBase64Url(bodyCiphertext),
      keys,
    };
    const body = `${E2EE_ENVELOPE_PREFIX}${bytesToBase64Url(utf8Encode(JSON.stringify(envelope)))}`;
    if (body.length > E2EE_MAX_BODY_LENGTH || !E2EE_BODY_PATTERN.test(body)) {
      throw new E2eeError("payload_too_large");
    }
    return body;
  } catch (error) {
    if (error instanceof E2eeError) throw error;
    throw new E2eeError("crypto_failed", "Could not encrypt the message");
  }
}

function isValidBase64UrlValue(value: unknown, minChars: number, maxChars: number): value is string {
  return (
    typeof value === "string" &&
    value.length >= minChars &&
    value.length <= maxChars &&
    BASE64URL_PATTERN.test(value)
  );
}

/** Validate and parse a `te2ee1.` body. Returns null for malformed input. */
export function parseChatEnvelope(body: string): MessageEnvelope | null {
  if (typeof body !== "string" || !E2EE_BODY_PATTERN.test(body)) return null;
  try {
    const decoded = utf8Decode(base64UrlToBytes(body.slice(E2EE_ENVELOPE_PREFIX.length)));
    const raw = JSON.parse(decoded) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const envelope = raw as Record<string, unknown>;
    if (
      envelope.v !== E2EE_ENVELOPE_VERSION ||
      envelope.alg !== E2EE_ENVELOPE_ALG ||
      !isUuid(envelope.sid) ||
      !isValidBase64UrlValue(envelope.iv, 8, 100) ||
      !isValidBase64UrlValue(envelope.ct, 8, 59993) ||
      !Array.isArray(envelope.keys) ||
      envelope.keys.length === 0 ||
      envelope.keys.length > 500
    ) {
      return null;
    }
    const keys: WrappedKeyEntry[] = [];
    for (const item of envelope.keys) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const entry = item as Record<string, unknown>;
      if (
        !isUuid(entry.uid) ||
        !isUuid(entry.did) ||
        !isValidPublicJwk(entry.epk) ||
        !isValidBase64UrlValue(entry.iv, 8, 100) ||
        !isValidBase64UrlValue(entry.ct, 16, 1000)
      ) {
        return null;
      }
      keys.push({
        uid: entry.uid,
        did: entry.did,
        epk: normalizePublicJwk(entry.epk),
        iv: entry.iv,
        ct: entry.ct,
      });
    }
    return {
      v: E2EE_ENVELOPE_VERSION,
      alg: E2EE_ENVELOPE_ALG,
      sid: envelope.sid,
      iv: envelope.iv,
      ct: envelope.ct,
      keys,
    };
  } catch {
    return null;
  }
}

/**
 * Decrypt a `te2ee1.` envelope with the local user's private key. Every entry
 * addressed to the user is tried (not just this device's id) so a recovered
 * key pair registered under a new device id can open older envelopes; AES-GCM
 * authentication decides the right entry. Returns null when nothing decrypts.
 */
export async function decryptChatEnvelope(input: {
  body: string;
  conversationId: string;
  userId: string;
  privateKeyJwk: PrivateDeviceJwk;
}): Promise<string | null> {
  const { body, conversationId, userId, privateKeyJwk } = input;
  const envelope = parseChatEnvelope(body);
  if (!envelope || !isValidPrivateJwk(privateKeyJwk)) return null;

  let localPrivateKey: CryptoKey;
  try {
    localPrivateKey = await importEcdhPrivateKey(privateKeyJwk);
  } catch {
    return null;
  }

  const aad = bodyAad(conversationId);
  const candidates = envelope.keys.filter((entry) => entry.uid === userId);
  for (const entry of candidates) {
    try {
      const senderEphemeral = await importEcdhPublicKey(entry.epk);
      const shared = await deriveSharedSecret(localPrivateKey, senderEphemeral);
      const info = wrapInfo(conversationId, entry.uid, entry.did);
      const wrapKey = await deriveAesKey(shared, WRAP_SALT, info);
      const contentKey = await aesGcmDecrypt(
        wrapKey,
        base64UrlToBytes(entry.iv),
        base64UrlToBytes(entry.ct),
        info,
      );
      if (contentKey.byteLength !== 32) continue;
      const contentKeyHandle = await crypto.subtle.importKey(
        "raw",
        toArrayBuffer(contentKey),
        { name: "AES-GCM", length: 256 },
        false,
        ["decrypt"],
      );
      const plaintext = await aesGcmDecrypt(
        contentKeyHandle,
        base64UrlToBytes(envelope.iv),
        base64UrlToBytes(envelope.ct),
        aad,
      );
      return utf8Decode(plaintext);
    } catch {
      // Wrong device key entry or corrupted wrap; try the next one.
    }
  }
  return null;
}

function isBackupBlob(value: unknown): value is BackupBlob {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const blob = value as Record<string, unknown>;
  return (
    blob.v === 1 &&
    isUuid(blob.device_id) &&
    typeof blob.label === "string" &&
    blob.label.length >= 1 &&
    blob.label.length <= 80 &&
    isValidPublicJwk(blob.public_key_jwk) &&
    isValidPrivateJwk(blob.private_key_jwk) &&
    keyPairsMatch(blob.public_key_jwk, blob.private_key_jwk) &&
    typeof blob.created_at === "string"
  );
}

/** Wrap the device private key + metadata with the account recovery key. */
export async function wrapKeyBackup(input: {
  userId: string;
  blob: BackupBlob;
  recoveryBytes: Uint8Array;
}): Promise<WrappedBackup> {
  const { userId, blob, recoveryBytes } = input;
  if (!isUuid(userId) || recoveryBytes.byteLength !== RECOVERY_KEY_BYTES || !isBackupBlob(blob)) {
    throw new E2eeError("crypto_failed", "Invalid backup input");
  }
  try {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const aad = backupAad(userId);
    const key = await deriveAesKey(recoveryBytes, salt, BACKUP_SALT_INFO);
    const ciphertext = await aesGcmEncrypt(
      key,
      iv,
      utf8Encode(
        JSON.stringify({
          ...blob,
          public_key_jwk: normalizePublicJwk(blob.public_key_jwk),
          private_key_jwk: normalizePrivateJwk(blob.private_key_jwk),
        }),
      ),
      aad,
    );
    const wrapped: WrappedBackup = {
      kdf: BACKUP_KDF,
      salt: bytesToBase64Url(salt),
      iv: bytesToBase64Url(iv),
      ct: bytesToBase64Url(ciphertext),
    };
    if (
      wrapped.salt.length < 16 ||
      wrapped.salt.length > 200 ||
      wrapped.iv.length < 8 ||
      wrapped.iv.length > 100 ||
      wrapped.ct.length < 32 ||
      wrapped.ct.length > 20000
    ) {
      throw new E2eeError("payload_too_large");
    }
    return wrapped;
  } catch (error) {
    if (error instanceof E2eeError) throw error;
    throw new E2eeError("crypto_failed", "Could not create the key backup");
  }
}

/** Unwrap the account key backup with a parsed recovery key. */
export async function unwrapKeyBackup(input: {
  userId: string;
  recoveryBytes: Uint8Array;
  backup: WrappedBackup;
}): Promise<BackupBlob> {
  const { userId, recoveryBytes, backup } = input;
  if (
    !isUuid(userId) ||
    recoveryBytes.byteLength !== RECOVERY_KEY_BYTES ||
    backup.kdf !== BACKUP_KDF ||
    !BASE64URL_PATTERN.test(backup.salt) ||
    !BASE64URL_PATTERN.test(backup.iv) ||
    !BASE64URL_PATTERN.test(backup.ct)
  ) {
    throw new E2eeError("invalid_recovery_code");
  }
  try {
    const salt = base64UrlToBytes(backup.salt);
    const iv = base64UrlToBytes(backup.iv);
    const ciphertext = base64UrlToBytes(backup.ct);
    const key = await deriveAesKey(recoveryBytes, salt, BACKUP_SALT_INFO);
    const plaintext = await aesGcmDecrypt(key, iv, ciphertext, backupAad(userId));
    const raw = JSON.parse(utf8Decode(plaintext)) as unknown;
    if (!isBackupBlob(raw)) {
      throw new E2eeError("crypto_failed");
    }
    return {
      v: 1,
      device_id: raw.device_id,
      label: raw.label,
      public_key_jwk: normalizePublicJwk(raw.public_key_jwk),
      private_key_jwk: normalizePrivateJwk(raw.private_key_jwk),
      created_at: raw.created_at,
    };
  } catch (error) {
    if (error instanceof E2eeError && error.code === "crypto_failed") throw error;
    throw new E2eeError("invalid_recovery_code");
  }
}
