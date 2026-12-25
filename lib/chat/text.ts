/** Plain-text link tokenizer for chat messages (no HTML is ever rendered). */

export interface ChatTextToken {
  type: "text" | "link";
  text: string;
  href?: string;
}

const LINK_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;

function countChar(value: string, char: string): number {
  let count = 0;
  for (const item of value) {
    if (item === char) count += 1;
  }
  return count;
}

/** Trim sentence punctuation and unmatched closing brackets from a URL candidate. */
function trimTrailingPunctuation(candidate: string): { url: string; trailing: string } {
  let end = candidate.length;
  while (end > 0 && /[.,!?;:'"\u2019\u201d]/.test(candidate[end - 1])) end -= 1;
  while (
    end > 0 &&
    candidate[end - 1] === ")" &&
    countChar(candidate.slice(0, end), ")") > countChar(candidate.slice(0, end), "(")
  ) {
    end -= 1;
  }
  return { url: candidate.slice(0, end), trailing: candidate.slice(end) };
}

/**
 * Split message text into plain-text and http(s)/www links. Every character
 * from the original text is preserved in order so React can render the tokens
 * as escaped text and safe anchors (target=_blank, rel=noopener).
 */
export function tokenizeChatText(text: string): ChatTextToken[] {
  const tokens: ChatTextToken[] = [];
  if (!text) return tokens;

  let cursor = 0;
  LINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null = LINK_RE.exec(text);

  while (match) {
    const start = match.index;
    const raw = match[0];
    const { url, trailing } = trimTrailingPunctuation(raw);

    if (url) {
      if (start > cursor) {
        tokens.push({ type: "text", text: text.slice(cursor, start) });
      }
      const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      tokens.push({ type: "link", text: url, href });
      if (trailing) tokens.push({ type: "text", text: trailing });
      cursor = start + raw.length;
    }

    match = LINK_RE.exec(text);
  }

  if (cursor < text.length) {
    tokens.push({ type: "text", text: text.slice(cursor) });
  }
  return tokens;
}
