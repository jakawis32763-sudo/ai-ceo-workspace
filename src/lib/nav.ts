export type NavItem = {
  key: string; href: string; label: string; labelTh: string; icon: string;
  phase: number; built: boolean; summary: string; planned?: string[];
};

// `built: true` only for modules backed by real persistence today.
export const NAV: NavItem[] = [
  { key: "dashboard", href: "/dashboard", label: "CEO Dashboard", labelTh: "แดชบอร์ด", icon: "LayoutDashboard", phase: 1, built: true, summary: "Command center" },
  { key: "businesses", href: "/businesses", label: "Businesses", labelTh: "ธุรกิจ", icon: "Building2", phase: 9, built: true, summary: "Business profiles, members and roles" },
  { key: "agents", href: "/agents", label: "AI Agent Team", labelTh: "ทีม AI", icon: "Bot", phase: 3, built: true, summary: "23 specialised agents coordinated by an orchestrator" },
  { key: "workflows", href: "/workflows", label: "Workflows", labelTh: "เวิร์กโฟลว์", icon: "Workflow", phase: 8, built: true, summary: "Visual workflow builder: draft, publish, version and run" },
  { key: "integrations", href: "/integrations", label: "Integrations", labelTh: "การเชื่อมต่อ", icon: "Plug", phase: 10, built: true, summary: "Provider status, signed webhooks and delivery monitoring" },
  { key: "approvals", href: "/approvals", label: "Approval Center", labelTh: "ศูนย์อนุมัติ", icon: "ShieldCheck", phase: 3, built: true, summary: "Owner decisions on consequential actions" },
  { key: "budget", href: "/budget", label: "AI Budget", labelTh: "งบ AI", icon: "Gauge", phase: 3, built: true, summary: "Monthly AI spending, limits and usage" },
  { key: "clients", href: "/clients", label: "My Clients", labelTh: "ลูกค้า", icon: "Users", phase: 1, built: true, summary: "Clients per workspace" },
  { key: "brands", href: "/brands", label: "Brand Workspaces", labelTh: "แบรนด์", icon: "Palette", phase: 1, built: true, summary: "Brand identity & guidelines" },
  { key: "projects", href: "/projects", label: "Projects & WIP", labelTh: "โปรเจกต์", icon: "KanbanSquare", phase: 1, built: true, summary: "Projects and tasks" },
  { key: "calendar", href: "/calendar", label: "Calendar", labelTh: "ปฏิทิน", icon: "CalendarDays", phase: 2, built: true,
    summary: "One calendar for meetings, shoots, deadlines, printing and payments.",
    planned: ["Day / week / month views", "Recurring events", "Google Calendar sync (needs OAuth credentials)", "Daily briefing with proposed — never silent — schedule changes"] },
  { key: "social", href: "/social", label: "Social Media Center", labelTh: "โซเชียล", icon: "Megaphone", phase: 5, built: false,
    summary: "Plan, compose, approve and publish across platforms.",
    planned: ["Accounts per brand (Facebook, Instagram, TikTok, YouTube, LINE OA, Threads, X, LinkedIn, Pinterest)", "Content calendar and post composer", "Publishing only via official APIs — success shown only when the platform confirms", "Manual publishing workflow where an API cannot publish", "Analytics and monthly reports"] },
  { key: "finance", href: "/finance", label: "Finance", labelTh: "การเงิน", icon: "Wallet", phase: 1, built: true, summary: "Ledgers per workspace" },
  { key: "tax", href: "/tax", label: "Tax Center", labelTh: "ภาษี", icon: "Receipt", phase: 4, built: false,
    summary: "Organises evidence for Thai personal and corporate tax — it does not file returns.",
    planned: ["Withholding-tax certificates (50 ทวิ) archive", "VAT 7% input/output records", "Configurable Section 40 income classes", "Exports for the external accounting firm"] },
  { key: "studio", href: "/studio", label: "3D Studio", labelTh: "สตูดิโอ 3D", icon: "Box", phase: 6, built: false,
    summary: "Business-development workspace for 3D modeling and printing (Bambu Lab A1 Combo, ZBrush).",
    planned: ["Model library with STL / OBJ / 3MF versions", "Filament, print-time, electricity, labour and failure-allowance cost calculator", "Quotations and production tracking", "Clear stages: concept image → reference → editable model → printable mesh → sliced file"] },
  { key: "admin", href: "/administration", label: "Administration", labelTh: "งานผู้ใหญ่บ้าน", icon: "Landmark", phase: 7, built: false,
    summary: "Village administration: documents, correspondence, meetings, community calendar.",
    planned: ["Incoming / outgoing correspondence register", "Meeting schedules and minutes", "Village project tracking", "Citizen records OFF by default — require explicit authorization, encryption and access logs"] },
  { key: "files", href: "/files", label: "File Manager", labelTh: "ไฟล์", icon: "FolderOpen", phase: 4, built: false,
    summary: "Supabase Storage with per-workspace buckets and evidence links.",
    planned: ["Per-workspace private storage", "Attach evidence to ledger entries and tasks", "Brand media libraries"] },
  { key: "memory", href: "/memory", label: "Knowledge & Memory", labelTh: "ความจำ AI", icon: "Brain", phase: 3, built: true, summary: "Inspectable, editable memory" },
  { key: "reports", href: "/reports", label: "Executive Report", labelTh: "รายงานผู้บริหาร", icon: "FileBarChart", phase: 9, built: true, summary: "Consolidated management summary across businesses; formal reports stay per workspace" },
  { key: "settings", href: "/settings", label: "Settings", labelTh: "ตั้งค่า", icon: "Settings", phase: 1, built: true, summary: "Workspaces, demo mode, audit log" },
];

export const navByHref = (href: string) => NAV.find((n) => n.href === href);
