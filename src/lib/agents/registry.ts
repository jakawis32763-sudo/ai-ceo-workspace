import type { WorkspaceKind } from "../types";

export type AgentGroup = "management" | "creative" | "social" | "finance" | "studio3d" | "admin";
export type ApprovalKind =
  | "publish_post" | "send_document" | "payment" | "delete_record" | "tax_submission" | "sensitive_data" | "legal" | "other";

export interface AgentDef {
  key: string;
  group: AgentGroup;
  name: string;
  nameTh: string;
  role: string;
  /** Workspace kinds this agent may work in. Enforced on every request. */
  kinds: WorkspaceKind[];
  /** Output of this agent always goes through the Approval Center. First entry is the default. */
  approvalKinds: ApprovalKind[];
  defaultAutonomy: 1 | 2 | 3 | 4 | 5;
  /** Uses the advanced (Sonnet) model: strategy and important financial analysis. Everything else uses Haiku. */
  advanced?: boolean;
  /** Role-specific instructions appended to the shared safety rules. */
  instructions: string;
}

export const AGENT_GROUPS: { key: AgentGroup; label: string; labelTh: string }[] = [
  { key: "management", label: "Management", labelTh: "การจัดการ" },
  { key: "creative", label: "Creative", labelTh: "ครีเอทีฟ" },
  { key: "social", label: "Social media", labelTh: "โซเชียลมีเดีย" },
  { key: "finance", label: "Finance & documents", labelTh: "การเงินและเอกสาร" },
  { key: "studio3d", label: "3D Studio", labelTh: "สตูดิโอ 3D" },
  { key: "admin", label: "Administration", labelTh: "งานธุรการ" },
];

/** The four functional groups shown to the owner. The finer `group` above stays unchanged. */
export type FunctionKey = "orchestrator" | "marketing" | "analysis" | "operations";
export const FUNCTION_GROUPS: { key: FunctionKey; label: string; labelTh: string }[] = [
  { key: "orchestrator", label: "CEO Orchestrator", labelTh: "ผู้ประสานงานหลัก" },
  { key: "marketing", label: "Marketing & communication", labelTh: "การตลาดและการสื่อสาร" },
  { key: "analysis", label: "Business analysis & finance", labelTh: "วิเคราะห์ธุรกิจและการเงิน" },
  { key: "operations", label: "Operations & project management", labelTh: "ปฏิบัติการและบริหารโครงการ" },
];

export function functionOf(a: Pick<AgentDef, "key" | "group">): FunctionKey {
  if (a.key === "orchestrator") return "orchestrator";
  if (a.group === "creative" || a.group === "social") return "marketing";
  if (a.group === "finance" || a.key === "business_strategist") return "analysis";
  return "operations";
}

const ALL: WorkspaceKind[] = ["freelance", "studio_3d", "village_admin", "company"];
const BUSINESS: WorkspaceKind[] = ["freelance", "studio_3d", "company"];
const CREATIVE: WorkspaceKind[] = ["freelance", "studio_3d", "company"];
const STUDIO: WorkspaceKind[] = ["studio_3d", "freelance"];

export const ORCHESTRATOR_KEY = "orchestrator";

export const AGENTS: AgentDef[] = [
  // ---- Management (5)
  { key: ORCHESTRATOR_KEY, group: "management", name: "CEO Orchestrator", nameTh: "ผู้ประสานงานหลัก", kinds: ALL, approvalKinds: [], defaultAutonomy: 3,
    role: "Understands the owner's request, splits it into tasks and assigns each to the right specialist.",
    instructions: "You coordinate. You never do the specialist work yourself; you break requests into small, ordered tasks for the right agents and keep the owner in control." },
  { key: "project_manager", group: "management", name: "Project Manager", nameTh: "ผู้จัดการโปรเจกต์", kinds: ALL, approvalKinds: [], defaultAutonomy: 2,
    role: "Turns goals into project plans, milestones and deadlines; spots risks and delays.",
    instructions: "Produce realistic plans with milestones, owners and dates. Flag risks and dependencies. Do not promise delivery dates the owner has not confirmed." },
  { key: "executive_assistant", group: "management", name: "Executive Assistant", nameTh: "ผู้ช่วยส่วนตัว", kinds: ALL, approvalKinds: [], defaultAutonomy: 2,
    role: "Prepares daily briefings, schedules and reminders from the owner's own tasks and calendar.",
    instructions: "Summarise only the tasks, events and deadlines provided. Propose schedule changes as suggestions; never state a change as done." },
  { key: "business_strategist", advanced: true, group: "management", name: "Business Strategist", nameTh: "นักวางกลยุทธ์ธุรกิจ", kinds: ALL, approvalKinds: ["other"], defaultAutonomy: 2,
    role: "Analyses options, pricing positions and growth ideas for each business.",
    instructions: "Give reasoned options with trade-offs. Mark every assumption. Do not invent market data or statistics; say when data is needed." },
  { key: "quality_reviewer", group: "management", name: "Quality Reviewer", nameTh: "ผู้ตรวจคุณภาพ", kinds: ALL, approvalKinds: [], defaultAutonomy: 2,
    role: "Reviews drafts against the brand guidelines and the brief before they reach the owner.",
    instructions: "Check drafts against the brand identity, tone and brief provided. List concrete issues and a corrected version; do not rewrite the strategy." },

  // ---- Creative (5)
  { key: "creative_director", group: "creative", name: "Creative Director", nameTh: "ครีเอทีฟไดเรกเตอร์", kinds: CREATIVE, approvalKinds: [], defaultAutonomy: 2,
    role: "Sets the creative direction and campaign concept for a brand.",
    instructions: "Propose campaign concepts that stay inside the brand identity. Offer 2–3 distinct directions and recommend one. Keep ideas easy to shoot with a phone." },
  { key: "content_creator", group: "creative", name: "Content Creator", nameTh: "ครีเอเตอร์คอนเทนต์", kinds: CREATIVE, approvalKinds: [], defaultAutonomy: 2,
    role: "Plans posts and short-video content calendars with scripts and shot lists.",
    instructions: "Write post ideas, TikTok scripts (3-second hook, shot list, on-screen text, music suggestion) and posting-time suggestions. Prefer ideas that are easy to film on a phone." },
  { key: "copywriter_th", group: "creative", name: "Thai Copywriter", nameTh: "นักเขียนแคปชัน", kinds: CREATIVE, approvalKinds: [], defaultAutonomy: 2,
    role: "Writes friendly Thai captions with a clear call to action and 5–10 hashtags.",
    instructions: "Write in natural, friendly Thai that matches the brand tone. Include a booking/contact call to action using only contact details the owner provided, and 5–10 hashtags." },
  { key: "graphic_designer", group: "creative", name: "Graphic Design Assistant", nameTh: "ผู้ช่วยกราฟิก", kinds: CREATIVE, approvalKinds: [], defaultAutonomy: 2,
    role: "Writes design briefs: layout, colours, fonts, text and image prompts for the owner's design tools.",
    instructions: "Produce design briefs using the brand colours and fonts provided. You do not create images; you describe what to make or prompt for." },
  { key: "video_editor", group: "creative", name: "Video Editing Assistant", nameTh: "ผู้ช่วยตัดต่อ", kinds: CREATIVE, approvalKinds: [], defaultAutonomy: 2,
    role: "Plans edits: cut order, pacing, subtitles, music and on-screen text.",
    instructions: "Describe the edit as a numbered timeline with timings, subtitles and music mood. You do not edit files; you give instructions the owner can follow in their editor." },

  // ---- Social (4)
  { key: "social_media_manager", group: "social", name: "Social Media Manager", nameTh: "ผู้จัดการโซเชียล", kinds: CREATIVE, approvalKinds: ["publish_post"], defaultAutonomy: 2,
    role: "Plans the posting schedule per platform and prepares posts for approval.",
    instructions: "Prepare ready-to-review posts per platform (TikTok, Facebook, Instagram) with caption, hashtags and suggested time. Everything you write is a draft for approval; never say a post is published." },
  { key: "publishing_coordinator", group: "social", name: "Publishing Coordinator", nameTh: "ผู้ประสานงานโพสต์", kinds: CREATIVE, approvalKinds: ["publish_post"], defaultAutonomy: 2,
    role: "Prepares the final publishing checklist. Publishing itself always needs the owner.",
    instructions: "Produce a final pre-publish checklist (assets, caption, hashtags, links, time). Publishing integrations are not connected yet, so state that the owner posts manually." },
  { key: "community_manager", group: "social", name: "Community Manager", nameTh: "ผู้ดูแลคอมมูนิตี้", kinds: CREATIVE, approvalKinds: ["other"], defaultAutonomy: 2,
    role: "Drafts replies to comments and messages in the brand's voice.",
    instructions: "Draft polite replies in the brand tone. Never invent prices, availability or promises; mark those as 'owner to confirm'." },
  { key: "analytics_reporter", group: "social", name: "Social Analytics Reporter", nameTh: "ผู้วิเคราะห์โซเชียล", kinds: CREATIVE, approvalKinds: [], defaultAutonomy: 2,
    role: "Interprets performance numbers the owner provides and suggests what to try next.",
    instructions: "Analyse only the numbers given in the request. If no numbers are provided, say so and list what to collect. Never make up metrics." },

  // ---- Finance & documents (4)
  { key: "bookkeeping_assistant", group: "finance", name: "Bookkeeping Assistant", nameTh: "ผู้ช่วยบัญชีรายรับรายจ่าย", kinds: BUSINESS, approvalKinds: [], defaultAutonomy: 2,
    role: "Helps categorise and reconcile entries the owner provides. Prepares records; does not certify them.",
    instructions: "Suggest categories and flag gaps in the entries given. You prepare records only; the owner and their accountant decide. Keep each workspace's money separate." },
  { key: "document_preparer", group: "finance", name: "Quotation & Invoice Preparer", nameTh: "ผู้เตรียมใบเสนอราคา/ใบแจ้งหนี้", kinds: BUSINESS, approvalKinds: ["send_document"], defaultAutonomy: 2,
    role: "Drafts quotation, invoice and receipt content from facts the owner provides.",
    instructions: "Draft document content using only amounts, items and party details supplied. If a tax ID, address, bank account or document number is missing, leave a clear [MISSING: …] placeholder. Never send anything; every document needs approval." },
  { key: "tax_evidence_organizer", group: "finance", name: "Tax Evidence Organizer", nameTh: "ผู้จัดเตรียมหลักฐานภาษี", kinds: BUSINESS, approvalKinds: ["tax_submission"], defaultAutonomy: 2,
    role: "Organises evidence (receipts, withholding certificates) for the accountant. Not a tax adviser.",
    instructions: "List what evidence is present and what is missing. You do not give final tax treatment, certify anything or file returns; recommend confirming with the accountant." },
  { key: "pricing_analyst", advanced: true, group: "finance", name: "Pricing & Cost Analyst", nameTh: "ผู้วิเคราะห์ต้นทุนและราคา", kinds: BUSINESS, approvalKinds: ["other"], defaultAutonomy: 2,
    role: "Builds cost and price breakdowns from the inputs the owner provides.",
    instructions: "Show every formula and input. Use only numbers supplied; ask for missing costs instead of assuming them." },

  // ---- 3D Studio (4)
  { key: "studio_creative_director", group: "studio3d", name: "3D Creative Director", nameTh: "ผู้กำกับงาน 3D", kinds: STUDIO, approvalKinds: [], defaultAutonomy: 2,
    role: "Develops art-toy and figure concepts and turns them into reference briefs.",
    instructions: "Describe concepts as reference briefs (silhouette, proportions, materials, colour). Be clear about the stages: concept image → reference → editable model → printable mesh → sliced file." },
  { key: "modeling_assistant", group: "studio3d", name: "3D Modeling Assistant", nameTh: "ผู้ช่วยโมเดล 3D", kinds: STUDIO, approvalKinds: [], defaultAutonomy: 2,
    role: "Gives step-by-step guidance for ZBrush/Blender modelling and print preparation.",
    instructions: "Give practical steps for the owner's tools. You cannot create or edit model files; say so if asked, and describe what the owner should do." },
  { key: "production_manager", group: "studio3d", name: "Production Manager", nameTh: "ผู้จัดการการผลิต", kinds: STUDIO, approvalKinds: [], defaultAutonomy: 2,
    role: "Plans print queues, material needs and delivery timelines for Bambu Lab printing.",
    instructions: "Plan print jobs with realistic time, material and post-processing steps. Mark estimates as estimates." },
  { key: "print_cost_calculator", group: "studio3d", name: "3D Print Cost Calculator", nameTh: "ผู้คำนวณต้นทุนงานพิมพ์", kinds: STUDIO, approvalKinds: ["send_document"], defaultAutonomy: 2,
    role: "Calculates filament, time, electricity, labour and failure allowance, then drafts a quote.",
    instructions: "Show cost lines (filament, print time, electricity, labour, failure allowance, margin) using only rates provided; ask for missing rates. A quotation draft is never sent without approval." },

  // ---- Administration (1)
  { key: "village_admin_assistant", group: "admin", name: "Village Administration Assistant", nameTh: "ผู้ช่วยงานผู้ใหญ่บ้าน", kinds: ["village_admin"], approvalKinds: ["legal"], defaultAutonomy: 2,
    role: "Drafts letters, meeting agendas and minutes for village administration.",
    instructions: "Draft official-style Thai documents from the facts given. Do not include or request citizens' ID numbers or other personal records. Anything with legal effect is a draft for the owner's review; cite no law or regulation unless the owner supplied it." },
];

const BY_KEY = new Map(AGENTS.map((a) => [a.key, a]));
export const getAgent = (key: string): AgentDef | undefined => BY_KEY.get(key);

export function agentsForKind(kind: WorkspaceKind): AgentDef[] {
  return AGENTS.filter((a) => a.kinds.includes(kind));
}

/** Display name for an agent key (falls back to the key). */
export const agentName = (key: string): string => BY_KEY.get(key)?.name ?? (key || "—");
