/** Initials and deterministic avatar colors. */

export const AVATAR_COLOR_COUNT = 8;

/** FNV-1a hash so the same username always lands on the same token color. */
export function avatarColorIndex(seed: string): number {
  const value = seed || "taktorng";
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % AVATAR_COLOR_COUNT;
}

export function getInitials(displayName: string, username: string): string {
  const words = displayName.trim().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    const first = Array.from(words[0])[0] ?? "";
    const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? "") : "";
    return (first + last).toUpperCase();
  }
  const handle = Array.from(username.trim())[0] ?? "";
  return handle ? handle.toUpperCase() : "?";
}
