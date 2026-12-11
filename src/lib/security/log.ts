import { redact } from "./redact";

export type Level = "info" | "warn" | "error";
/** One JSON line per event (easy to search in Vercel logs). Never pass request bodies; fields are redacted regardless. */
export function logEvent(level: Level, event: string, fields: Record<string, unknown> = {}, sink: (line: string) => void = (l) => (level === "error" ? console.error(l) : level === "warn" ? console.warn(l) : console.log(l))) {
  sink(JSON.stringify({ t: new Date().toISOString(), level, event, ...(redact(fields) as object) }));
}
