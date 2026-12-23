/**
 * Copies plain text to the clipboard. Uses the async Clipboard API when it is
 * available and permitted, and falls back to a hidden textarea + execCommand
 * for browsers/contexts where the async API is blocked (e.g. non-secure
 * origins or older mobile WebViews).
 */
export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Permission denied or insecure context: try the legacy fallback below.
    }
  }

  if (typeof document === "undefined") throw new Error("Clipboard is not available");

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);

  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand("copy");
    if (!copied) throw new Error("Copy command was rejected");
  } finally {
    document.body.removeChild(textarea);
  }
}
