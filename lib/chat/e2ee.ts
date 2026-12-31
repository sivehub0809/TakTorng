/**
 * Client-side chat E2EE glue: turns server messages/previews into display
 * values, and maps E2EE failure codes to localized copy.
 */

import { decryptEnvelopeForUser, type DecryptResult } from "@/lib/e2ee/service";
import { isE2eeError } from "@/lib/e2ee/errors";
import { isEncryptedBody } from "@/lib/e2ee/crypto";
import type { MessageKey } from "@/lib/i18n";

import type { ChatMessage } from "./types";

/**
 * Decrypt one server-shaped message for display. Legacy/plaintext rows pass
 * through untouched; encrypted rows never expose ciphertext in `body` — a
 * failed decrypt leaves `body: ""` and `e2ee_locked: true` while keeping the
 * envelope in `e2ee_ciphertext` for retry after recovery.
 */
export async function decryptChatMessage(meId: string, message: ChatMessage): Promise<ChatMessage> {
  if (message.e2ee_version !== 1) return message;
  const rawBody = isEncryptedBody(message.body)
    ? message.body
    : message.e2ee_ciphertext && isEncryptedBody(message.e2ee_ciphertext)
      ? message.e2ee_ciphertext
      : null;
  if (!rawBody) {
    if (message.e2ee_locked) return message;
    // Already decrypted (or an empty/deleted client shape): nothing to do.
    return message;
  }
  const result = await decryptEnvelopeForUser(meId, message.conversation_id, rawBody);
  return {
    ...message,
    body: result.ok ? result.text : "",
    e2ee_ciphertext: rawBody,
    e2ee_locked: !result.ok,
  };
}

export function decryptChatMessages(meId: string, messages: ChatMessage[]): Promise<ChatMessage[]> {
  return Promise.all(messages.map((message) => decryptChatMessage(meId, message)));
}

/** Decrypt a chat-list preview envelope for a conversation. */
export function decryptChatPreview(
  meId: string,
  conversationId: string,
  body: string,
): Promise<DecryptResult> {
  return decryptEnvelopeForUser(meId, conversationId, body);
}

export function e2eeErrorKey(error: unknown): MessageKey {
  if (!isE2eeError(error)) return "e2ee.errorGeneric";
  switch (error.code) {
    case "not_ready":
      return "e2ee.errorNotReady";
    case "recipient_not_ready":
      return "e2ee.errorRecipientNotReady";
    case "device_revoked":
      return "e2ee.errorDeviceRevoked";
    case "payload_too_large":
      return "e2ee.errorTooLong";
    case "invalid_code_format":
      return "e2ee.errorInvalidFormat";
    case "invalid_recovery_code":
      return "e2ee.errorInvalidCode";
    case "no_backup":
      return "e2ee.errorNoBackup";
    case "storage_failed":
      return "e2ee.errorStorage";
    case "network":
      return "e2ee.errorNetwork";
    case "crypto_failed":
      return "e2ee.errorCrypto";
    default:
      return "e2ee.errorGeneric";
  }
}
