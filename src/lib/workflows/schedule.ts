import { z } from "zod";

/**
 * Data-only schedules, evaluated in Asia/Bangkok (UTC+7, no daylight saving). No cron strings, no code.
 *  - interval: every N minutes (15..1440)   - daily: at HH:MM   - weekly: on a weekday (0 = Sunday) at HH:MM
 */
const TZ_OFFSET_MS = 7 * 3_600_000;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "time must be HH:MM (24 hours)");

export const scheduleSchema = z.discriminatedUnion("cadence", [
  z.strictObject({ cadence: z.literal("interval"), everyMinutes: z.number().int().min(15).max(1440) }),
  z.strictObject({ cadence: z.literal("daily"), time }),
  z.strictObject({ cadence: z.literal("weekly"), weekday: z.number().int().min(0).max(6), time }),
]);
export type Schedule = z.infer<typeof scheduleSchema>;

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** The first scheduled moment strictly after `after`. Pure and deterministic. */
export function nextRun(s: Schedule, after: Date): Date {
  if (s.cadence === "interval") return new Date(after.getTime() + s.everyMinutes * 60_000);
  const [hh, mm] = s.time.split(":").map(Number);
  const local = new Date(after.getTime() + TZ_OFFSET_MS);                    // read UTC fields as Bangkok wall-clock
  let candidate = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hh, mm);
  const at = (c: number) => new Date(c - TZ_OFFSET_MS);
  if (s.cadence === "daily") { if (at(candidate) <= after) candidate += 86_400_000; return at(candidate); }
  const todayDow = new Date(candidate).getUTCDay();
  let add = (s.weekday - todayDow + 7) % 7;
  if (add === 0 && at(candidate) <= after) add = 7;
  return at(candidate + add * 86_400_000);
}

export function describeSchedule(s: Schedule): string {
  if (s.cadence === "interval") return s.everyMinutes % 60 === 0 ? `every ${s.everyMinutes / 60} h` : `every ${s.everyMinutes} min`;
  return s.cadence === "daily" ? `every day at ${s.time} (Bangkok)` : `every ${WEEKDAYS[s.weekday]} at ${s.time} (Bangkok)`;
}

/**
 * What a tick should do for one trigger row.
 *  - never initialised → just set the first run time (no catch-up fire)
 *  - overdue → fire ONCE for the scheduled time, then jump to the first run after now (no burst of missed runs)
 */
export function planTick(s: Schedule, nextRunAt: Date | null, now: Date): { fire: boolean; scheduled: Date | null; next: Date } {
  if (!nextRunAt) return { fire: false, scheduled: null, next: nextRun(s, now) };
  if (nextRunAt > now) return { fire: false, scheduled: null, next: nextRunAt };
  return { fire: true, scheduled: nextRunAt, next: nextRun(s, now) };
}
