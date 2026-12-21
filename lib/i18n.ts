import messages from "@/messages/en.json";

/**
 * Every piece of user-facing copy lives in messages/en.json.
 * `t()` looks a key up and fills `{placeholders}` when values are supplied.
 */
export type MessageKey = keyof typeof messages;

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const template: string = messages[key];
  if (!vars) return template;

  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}
