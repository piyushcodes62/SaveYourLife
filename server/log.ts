// Minimal structured server logging for Netlify Function / local dev logs.
// Only primitive, explicitly chosen fields are emitted — never request bodies,
// headers, cookies, emails, tokens, or raw provider error text.

type LogLevel = 'info' | 'warn' | 'error';
type LogValue = string | number | boolean | undefined;

export function logServerEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, LogValue> = {},
): void {
  const entry: Record<string, LogValue> = {
    ts: new Date().toISOString(),
    level,
    event,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) entry[key] = value;
  }
  let line: string;
  try {
    line = JSON.stringify(entry);
  } catch {
    line = JSON.stringify({ ts: new Date().toISOString(), level, event });
  }
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
}
