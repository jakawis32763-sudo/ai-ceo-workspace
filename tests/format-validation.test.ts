import { workspaceTypeLabel } from "@/lib/labels";
import { describe, expect, it } from "vitest";
import { addDays, monthRange, todayISO } from "@/lib/format";
import { brandSchema, clientSchema, ledgerSchema, projectSchema } from "@/lib/validation";

const WS = "11111111-1111-4111-8111-111111111111";

describe("dates", () => {
  it("uses Bangkok time for today", () => {
    // 2026-12-07 18:30 UTC is already 2026-12-08 in Thailand
    expect(todayISO(new Date("2026-12-07T18:30:00Z"))).toBe("2026-12-08");
  });
  it("computes month ranges incl. leap years", () => {
    expect(monthRange("2028-02-10")).toEqual({ start: "2028-02-01", end: "2028-02-29" });
    expect(monthRange("2026-12-07")).toEqual({ start: "2026-12-01", end: "2026-12-31" });
  });
  it("adds days across month ends", () => expect(addDays("2026-12-30", 3)).toBe("2027-01-02"));
});

describe("validation", () => {
  it("normalises empty strings to null and trims", () => {
    const r = clientSchema.parse({ workspace_id: WS, name: "  Fairy  ", email: "", tax_id: "" });
    expect(r.name).toBe("Fairy");
    expect(r.email).toBeNull();
  });
  it("rejects malformed Thai tax IDs", () => {
    expect(clientSchema.safeParse({ workspace_id: WS, name: "x", tax_id: "12345" }).success).toBe(false);
  });
  it("parses brand colors and rejects invalid hex", () => {
    expect(brandSchema.parse({ workspace_id: WS, name: "b", status: "active", colors: "#B9A6E8, #2a2a33" }).colors).toEqual(["#B9A6E8", "#2a2a33"]);
    expect(brandSchema.safeParse({ workspace_id: WS, name: "b", status: "active", colors: "purple" }).success).toBe(false);
  });
  it("requires due date after start date", () => {
    expect(projectSchema.safeParse({ workspace_id: WS, name: "p", start_date: "2026-12-10", due_date: "2026-12-01" }).success).toBe(false);
  });
  const entry = { workspace_id: WS, entry_type: "income", status: "expected", category: "project", description: "d", gross_amount: "1,000", document_date: "2026-12-07" };
  it("accepts comma-formatted amounts", () => expect(ledgerSchema.parse(entry).gross_amount).toBe(1000));
  it("requires a settled date for settled entries", () => {
    expect(ledgerSchema.safeParse({ ...entry, status: "settled" }).success).toBe(false);
    expect(ledgerSchema.safeParse({ ...entry, status: "settled", settled_date: "2026-12-07" }).success).toBe(true);
  });
  it("rejects negative amounts and excessive withholding", () => {
    expect(ledgerSchema.safeParse({ ...entry, gross_amount: "-5" }).success).toBe(false);
    expect(ledgerSchema.safeParse({ ...entry, wht_amount: "5000" }).success).toBe(false);
  });
  it("does not allow an income class on expenses", () => {
    expect(ledgerSchema.safeParse({ ...entry, entry_type: "expense", income_class: "40(2)" }).success).toBe(false);
  });
});

describe("workspace type label", () => {
  it("names client businesses apart from the owner's own freelance workspace", () => {
    expect(workspaceTypeLabel({ kind: "freelance", code: "A" })).toBe("Personal Freelance");
    expect(workspaceTypeLabel({ kind: "freelance", code: "B" })).toBe("Client business");
    expect(workspaceTypeLabel({ kind: "company", code: "D" })).toBe("Company");
  });
});
