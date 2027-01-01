"use client";

import { memo } from "react";

import { tokenizeChatText } from "@/lib/chat/text";
import { cn } from "@/lib/cn";

interface ChatRichTextProps {
  text: string;
  className?: string;
}

/**
 * Renders a message body as plain text (never HTML) with http(s)/www links
 * turned into safe external anchors. Newlines and spacing are preserved.
 */
export const ChatRichText = memo(function ChatRichText({ text, className }: ChatRichTextProps) {
  const tokens = tokenizeChatText(text);

  return (
    <span className={cn("break-words whitespace-pre-wrap", className)}>
      {tokens.map((token, index) =>
        token.type === "link" && token.href ? (
          <a
            key={index}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            data-chat-link="true"
            className="underline decoration-current/70 underline-offset-2 transition-opacity hover:opacity-80 [overflow-wrap:anywhere]"
          >
            {token.text}
          </a>
        ) : (
          <span key={index}>{token.text}</span>
        ),
      )}
    </span>
  );
});
