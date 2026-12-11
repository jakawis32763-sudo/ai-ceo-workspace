import { z } from "zod";
import type { Workspace } from "../types";

export const BUSINESS_KEYS = ["personal_freelance", "fairy_nails_spa", "kwanjai_farm", "company_stucco", "baan_suksamran", "bang_chan_community", "studio_3d"] as const;
export type BusinessKey = (typeof BUSINESS_KEYS)[number];

export type FieldKind = "int" | "money" | "text" | "textarea" | "list";
export type ProfileField = { name: string; label: string; kind: FieldKind; hint?: string; max?: number };
export type BusinessDef = {
  key: BusinessKey; label: string; labelTh: string; summary: string;
  /** Counted in the consolidated management totals. Personal and holding-style workspaces are listed but never summed in. */
  consolidate: boolean; fields: ProfileField[]; note?: string;
};

const target: ProfileField = { name: "monthlyRevenueTarget", label: "Monthly revenue target (THB)", kind: "money", hint: "Your own target. Leave empty if you have none." };

export const BUSINESSES: Record<BusinessKey, BusinessDef> = {
  baan_suksamran: {
    key: "baan_suksamran", label: "Baan Suksamran", labelTh: "บ้านสุขสำราญ", consolidate: true,
    summary: "Housing project in Phetchaburi: sales pipeline, construction and marketing.",
    fields: [
      { name: "totalUnits", label: "Total units in the project", kind: "int" },
      { name: "soldUnits", label: "Units sold or reserved", kind: "int", hint: "Entered by you; never inferred." },
      { name: "monthlyLeadTarget", label: "Monthly lead target", kind: "int" },
      { name: "salesChannels", label: "Sales channels", kind: "list", hint: "One per line, e.g. Facebook, walk-in." },
      target,
    ],
  },
  fairy_nails_spa: {
    key: "fairy_nails_spa", label: "Fairy Nails & Spa", labelTh: "Fairy Nail and Spa", consolidate: true,
    summary: "Nail and spa shop: services, bookings and social content.",
    fields: [
      { name: "openingHours", label: "Opening hours", kind: "text", max: 200 },
      { name: "serviceCategories", label: "Service categories", kind: "list" },
      { name: "bookingChannels", label: "Booking channels", kind: "list" },
      target,
    ],
  },
  kwanjai_farm: {
    key: "kwanjai_farm", label: "KWANJAI FARM", labelTh: "ขวัญใจฟาร์ม", consolidate: true,
    summary: "Crab farm: wholesale and retail.",
    fields: [
      { name: "products", label: "Products", kind: "list" },
      { name: "salesChannels", label: "Sales channels", kind: "list" },
      { name: "deliveryAreas", label: "Delivery areas", kind: "list" },
      target,
    ],
  },
  bang_chan_community: {
    key: "bang_chan_community", label: "Bang Chan Community", labelTh: "ชุมชนและหมู่บ้าน บางจาน", consolidate: true,
    summary: "Village administration and community work.",
    note: "Citizen records are OFF and cannot be switched on from here. Nothing in this profile may contain personal records.",
    fields: [
      { name: "village", label: "Village", kind: "text", max: 120 },
      { name: "meetingDay", label: "Regular meeting day", kind: "text", max: 120 },
      { name: "officeHours", label: "Office hours", kind: "text", max: 200 },
      { name: "teamNotes", label: "Working notes", kind: "textarea", max: 1000 },
    ],
  },
  personal_freelance: { key: "personal_freelance", label: "Personal & Freelance", labelTh: "งานฟรีแลนซ์ส่วนตัว", consolidate: false,
    summary: "Personal money stays out of company totals.", fields: [{ name: "notes", label: "Notes", kind: "textarea", max: 1000 }] },
  company_stucco: { key: "company_stucco", label: "Company (stucco craft)", labelTh: "บริษัท ส.บุญประเสริฐศิลป์", consolidate: false,
    summary: "Registered company: reported on its own.", fields: [{ name: "notes", label: "Notes", kind: "textarea", max: 1000 }] },
  studio_3d: { key: "studio_3d", label: "3D Studio", labelTh: "สตูดิโอ 3D", consolidate: false,
    summary: "Business development stage.", fields: [{ name: "notes", label: "Notes", kind: "textarea", max: 1000 }] },
};

/** Same rule as the database function infer_business_key. */
export function businessKeyOf(w: Pick<Workspace, "kind" | "name"> & { business_key?: string | null }): BusinessKey | null {
  if (w.business_key && (BUSINESS_KEYS as readonly string[]).includes(w.business_key)) return w.business_key as BusinessKey;
  const n = w.name.toLowerCase();
  if (n.includes("fairy nail")) return "fairy_nails_spa";
  if (n.includes("kwanjai")) return "kwanjai_farm";
  if (n.includes("baan suksamran")) return "baan_suksamran";
  if (w.kind === "village_admin") return "bang_chan_community";
  if (w.kind === "studio_3d") return "studio_3d";
  if (w.kind === "company") return "company_stucco";
  if (n.startsWith("personal")) return "personal_freelance";
  return null;
}

const emptyToUndef = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
function fieldSchema(f: ProfileField): z.ZodType {
  switch (f.kind) {
    case "int": return z.preprocess(emptyToUndef, z.coerce.number().int().min(0).max(1_000_000).optional());
    case "money": return z.preprocess(emptyToUndef, z.coerce.number().min(0).max(1_000_000_000).optional());
    case "text": case "textarea": return z.preprocess(emptyToUndef, z.string().trim().max(f.max ?? 300).optional());
    case "list": return z.preprocess((v) => (typeof v === "string" ? v.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : v),
      z.array(z.string().max(80)).max(20).optional());
  }
}

/** Strict: unknown keys are rejected, so a profile can never carry arbitrary data. */
export function profileSchema(key: BusinessKey) {
  const shape = Object.fromEntries(BUSINESSES[key].fields.map((f) => [f.name, fieldSchema(f)]));
  const base = z.strictObject(shape);
  return key === "baan_suksamran"
    ? base.refine((p) => (p as { soldUnits?: number; totalUnits?: number }).soldUnits === undefined || (p as { totalUnits?: number }).totalUnits === undefined
        || (p as { soldUnits: number }).soldUnits <= (p as { totalUnits: number }).totalUnits, { message: "Sold units cannot exceed total units.", path: ["soldUnits"] })
    : base;
}

export type Profile = Record<string, unknown>;
/** Reads the stored profile defensively: anything that no longer validates is dropped, never trusted. */
export function readProfile(w: Pick<Workspace, "settings" | "kind" | "name"> & { business_key?: string | null }): Profile {
  const key = businessKeyOf(w);
  const raw = (w.settings as { profile?: unknown } | null)?.profile;
  if (!key || !raw || typeof raw !== "object") return {};
  const r = profileSchema(key).safeParse(raw);
  return r.success ? (r.data as Profile) : {};
}

export const revenueTargetOf = (p: Profile): number | null => (typeof p.monthlyRevenueTarget === "number" ? p.monthlyRevenueTarget : null);
