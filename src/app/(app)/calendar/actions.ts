"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAppContext } from "@/lib/context";
import { dbError } from "@/lib/actions";
import { EVENT_KINDS, EVENT_REPEATS } from "@/lib/labels";
import { formToObject, zodErrors, type FormState } from "@/lib/validation";

const optText = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().max(1000).nullable().optional());
const optUuid = z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable().optional());
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");
const time = z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM").nullable().optional());

const eventSchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace"),
  title: z.string().trim().min(1, "Required").max(200),
  kind: z.enum(EVENT_KINDS as [string, ...string[]]),
  date, start_time: time, end_time: time,
  all_day: z.preprocess((v) => v === "on", z.boolean()),
  location: optText, notes: optText,
  brand_id: optUuid,
  repeat: z.enum(EVENT_REPEATS as [string, ...string[]]),
  repeat_until: z.preprocess((v) => (v === "" ? null : v), date.nullable().optional()),
}).superRefine((e, ctx) => {
  if (!e.all_day && !e.start_time) ctx.addIssue({ code: "custom", message: "Add a start time or tick All day", path: ["start_time"] });
  if (e.end_time && e.start_time && e.end_time < e.start_time) ctx.addIssue({ code: "custom", message: "End must be after start", path: ["end_time"] });
  if (e.repeat !== "none" && e.repeat_until && e.repeat_until < e.date) ctx.addIssue({ code: "custom", message: "Repeat-until is before the start date", path: ["repeat_until"] });
});

/** Times are entered in Thailand time (UTC+7). */
const stamp = (d: string, t: string) => `${d}T${t}:00+07:00`;

export async function createEvent(_: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await getAppContext();
  const parsed = eventSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { errors: zodErrors(parsed.error) };
  const e = parsed.data;
  const { error } = await supabase.from("events").insert({
    workspace_id: e.workspace_id, title: e.title, kind: e.kind, all_day: e.all_day, location: e.location ?? null, notes: e.notes ?? null,
    brand_id: e.brand_id ?? null, repeat: e.repeat, repeat_until: e.repeat === "none" ? null : e.repeat_until ?? null,
    starts_at: stamp(e.date, e.all_day ? "00:00" : e.start_time!),
    ends_at: e.all_day ? null : e.end_time ? stamp(e.date, e.end_time) : null,
  });
  if (error) return dbError(error);
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
  return { ok: true, message: "Event added." };
}

export async function deleteEvent(fd: FormData) {
  const { supabase } = await getAppContext();
  await supabase.from("events").delete().eq("id", String(fd.get("id")));
  revalidatePath("/calendar");
  revalidatePath("/dashboard");
}
