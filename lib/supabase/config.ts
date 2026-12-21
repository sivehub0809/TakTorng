export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

/**
 * Reads the public Supabase settings from the environment.
 *
 * Only the URL and the anon key are ever used in this project. If either is
 * missing (or the URL is malformed) we return null so the UI can show a
 * friendly full-screen message instead of crashing.
 *
 * Both variables are referenced literally so Next.js can inline them into
 * the client bundle at build time.
 */
export function getSupabaseConfig(): SupabaseConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";

  if (!url || !anonKey) return null;

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  } catch {
    return null;
  }

  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}
