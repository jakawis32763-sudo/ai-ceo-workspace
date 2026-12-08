import { z } from "zod";
import { BRAND_STATUSES, CLIENT_STATUSES, MEMORY_CATEGORIES, PRIORITIES, WORK_STATUSES } from "./labels";

const optText = (max = 2000) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : typeof v === "string" ? v.trim() : v),
    z.string().max(max).nullable().optional());
const reqText = (max = 200) => z.string().trim().min(1, "Required").max(max);
const optDate = z.preprocess((v) => (v === "" ? null : v),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").nullable().optional());
const optUuid = z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable().optional());
const money = z.preprocess((v) => (v === "" || v == null ? 0 : Number(String(v).replace(/,/g, ""))),
  z.number({ message: "Must be a number" }).min(0, "Cannot be negative").max(999_999_999_999));
const optInt = (max: number) => z.preprocess((v) => (v === "" || v == null ? null : Number(v)),
  z.number().int().min(0).max(max).nullable().optional());

const hexList = z.preprocess(
  (v) => (typeof v === "string" ? v.split(/[\s,]+/).filter(Boolean) : v ?? []),
  z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/, "Colors must be #RRGGBB")).max(12));
const textList = z.preprocess(
  (v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : v ?? []),
  z.array(z.string().max(80)).max(12));

export const clientSchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace"),
  name: reqText(),
  name_en: optText(200),
  contact_name: optText(200),
  phone: optText(40),
  email: z.preprocess((v) => (v === "" ? null : v), z.string().email("Invalid email").nullable().optional()),
  line_id: optText(80),
  address: optText(500),
  tax_id: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^\d{13}$/, "Thai tax ID is 13 digits").nullable().optional()),
  notes: optText(),
  status: z.enum(CLIENT_STATUSES as [string, ...string[]]).default("active"),
});

export const brandSchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace"),
  client_id: optUuid,
  name: reqText(),
  name_th: optText(200),
  status: z.enum(BRAND_STATUSES as [string, ...string[]]),
  description: optText(),
  colors: hexList,
  fonts: textList,
  tone_of_voice: optText(),
  target_audience: optText(),
  content_strategy: optText(4000),
  preferences: optText(4000),
  notes: optText(),
});

export const projectSchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace"),
  client_id: optUuid,
  brand_id: optUuid,
  name: reqText(),
  description: optText(),
  status: z.enum(WORK_STATUSES as [string, ...string[]]).default("new"),
  priority: z.enum(PRIORITIES as [string, ...string[]]).default("medium"),
  start_date: optDate,
  due_date: optDate,
  budget: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().min(0).nullable().optional()),
  is_recurring: z.preprocess((v) => v === "on" || v === true, z.boolean()),
}).refine((p) => !p.start_date || !p.due_date || p.due_date >= p.start_date, {
  message: "Due date must be on or after start date", path: ["due_date"],
});

export const taskSchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace"),
  project_id: optUuid,
  title: reqText(300),
  status: z.enum(WORK_STATUSES as [string, ...string[]]).default("new"),
  priority: z.enum(PRIORITIES as [string, ...string[]]).default("medium"),
  due_date: optDate,
  est_minutes: optInt(10_000),
});

export const ledgerSchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace"),
  entry_type: z.enum(["income", "expense"]),
  status: z.enum(["expected", "settled", "cancelled"]),
  category: reqText(60),
  description: reqText(300),
  client_id: optUuid,
  gross_amount: money,
  vat_amount: money,
  wht_amount: money,
  document_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  due_date: optDate,
  settled_date: optDate,
  income_class: optText(40),
}).superRefine((e, ctx) => {
  if (e.status === "settled" && !e.settled_date)
    ctx.addIssue({ code: "custom", message: "Settled entries need a settled date", path: ["settled_date"] });
  if (e.wht_amount > e.gross_amount + e.vat_amount)
    ctx.addIssue({ code: "custom", message: "Withholding cannot exceed gross + VAT", path: ["wht_amount"] });
  if (e.entry_type === "expense" && e.income_class)
    ctx.addIssue({ code: "custom", message: "Income class applies to income only", path: ["income_class"] });
});

export const workspaceDetailsSchema = z.object({
  legal_name: optText(300),
  tax_id: z.preprocess((v) => (v === "" ? null : v), z.string().regex(/^\d{13}$/, "Thai tax ID is 13 digits").nullable().optional()),
  address: optText(600),
  phone: optText(40),
  email: z.preprocess((v) => (v === "" ? null : v), z.string().email().nullable().optional()),
  vat_registered: z.preprocess((v) => v === "on" || v === true, z.boolean()),
});

export const chatSchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace"),
  brand_id: optUuid,
  conversation_id: optUuid,
  agent_key: z.string().min(2).max(60),
  message: z.string().trim().min(1, "Write a message").max(6000, "Too long (max 6000 characters)"),
});

export const planRequestSchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace"),
  brand_id: optUuid,
  request: z.string().trim().min(5, "Describe what you need").max(4000, "Too long (max 4000 characters)"),
});

export const memorySchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace"),
  brand_id: optUuid,
  category: z.enum(MEMORY_CATEGORIES as [string, ...string[]]),
  content: z.string().trim().min(3, "Write the preference or rule").max(1000, "Too long (max 1000 characters)"),
});

const num = (min: number, max: number) => z.preprocess((v) => (v === "" || v == null ? NaN : Number(String(v).replace(/,/g, ""))),
  z.number({ message: "Must be a number" }).min(min, `At least ${min}`).max(max, `At most ${max}`));

export const budgetSchema = z.object({
  monthly_budget_thb: num(1, 100000), general_budget_thb: num(0, 100000), advanced_budget_thb: num(0, 100000), reserve_thb: num(0, 100000),
  daily_budget_thb: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().min(1).max(100000).nullable()),
  max_requests_per_day: num(1, 2000), max_agent_depth: num(1, 4), usd_thb: num(1, 200),
  price_light_in_usd: num(0, 1000), price_light_out_usd: num(0, 1000), price_adv_in_usd: num(0, 1000), price_adv_out_usd: num(0, 1000),
  warn_pct: num(1, 100), restrict_pct: num(1, 100),
}).refine((d) => d.general_budget_thb + d.advanced_budget_thb <= d.monthly_budget_thb, { path: ["advanced_budget_thb"], message: "General + advanced must not exceed the monthly budget" })
  .refine((d) => d.warn_pct <= d.restrict_pct, { path: ["warn_pct"], message: "Warning % must not be higher than the restriction %" });

export type FieldErrors = Record<string, string>;
export type FormState = { ok?: boolean; message?: string; errors?: FieldErrors };

export function formToObject(fd: FormData): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) if (!k.startsWith("$")) o[k] = typeof v === "string" ? v : v.name;
  return o;
}

export function zodErrors(err: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const i of err.issues) {
    const key = String(i.path[0] ?? "_");
    out[key] ??= i.message;
  }
  return out;
}
