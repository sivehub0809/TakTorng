/** Byte / base64url / base32 helpers shared by the E2EE client modules. */

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_LOOKUP = new Map<string, number>(
  Array.from(BASE32_ALPHABET).map((char, index) => [char, index]),
);

export function utf8Encode(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

export function utf8Decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** Copy a typed array into a standalone ArrayBuffer (WebCrypto accepts BufferSource). */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    const slice = bytes.subarray(index, Math.min(index + chunk, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error("Invalid base64url value");
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const standard = value.replace(/-/g, "+").replace(/_/g, "/") + padding;
  const binary = atob(standard);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function bytesToBase32(bytes: Uint8Array): string {
  let output = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32_ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  }
  return output;
}

/** Encode 32 random bytes as a grouped uppercase recovery code (13 groups of 4). */
export function encodeRecoveryCode(bytes: Uint8Array): string {
  if (bytes.byteLength !== 32) throw new Error("Recovery key must be 32 bytes");
  const raw = bytesToBase32(bytes);
  return raw.match(/.{1,4}/g)?.join("-") ?? raw;
}

/** Parse a recovery code into its 32 key bytes, or null when malformed. */
export function decodeRecoveryCode(input: string): Uint8Array | null {
  const cleaned = input.replace(/[\s-]+/g, "").toUpperCase();
  if (cleaned.length !== 52) return null;
  for (const char of cleaned) {
    if (!BASE32_LOOKUP.has(char)) return null;
  }
  // 32 bytes = 256 bits; the final base32 symbol carries 4 padding bits that
  // must be zero so only one canonical spelling is accepted.
  const lastValue = BASE32_LOOKUP.get(cleaned[cleaned.length - 1]) ?? 0;
  if ((lastValue & 0x0f) !== 0) return null;
  const bytes = new Uint8Array(32);
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (const char of cleaned) {
    buffer = (buffer << 5) | (BASE32_LOOKUP.get(char) ?? 0);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[offset] = (buffer >>> bits) & 0xff;
      offset += 1;
    }
  }
  if (offset !== 32) return null;
  return bytes;
}

/** Canonical grouped recovery code, or null when malformed. */
export function canonicalRecoveryCode(input: string): string | null {
  const bytes = decodeRecoveryCode(input);
  return bytes ? encodeRecoveryCode(bytes) : null;
}

/** Normalize user input (case, spaces, missing hyphens) into the canonical code. */
export function normalizeRecoveryCode(input: string): string | null {
  return canonicalRecoveryCode(input);
}

/** Parse a recovery code into its 32 key bytes, or null when malformed. */
export function parseRecoveryCode(input: string): Uint8Array | null {
  return decodeRecoveryCode(input);
}
