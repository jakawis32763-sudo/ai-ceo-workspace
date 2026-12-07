import Link from "next/link";
import { notFound } from "next/navigation";
import { NAV } from "@/lib/nav";
import { Badge, Card, PageHeader } from "@/components/ui";

// Roadmap modules that are not built yet. They say so plainly instead of
// showing mock screens.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  return { title: NAV.find((n) => n.href === `/${module}`)?.label ?? "Not found" };
}

export default async function PlannedModule({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  const item = NAV.find((n) => n.href === `/${module}` && !n.built);
  if (!item) notFound();
  return (
    <>
      <PageHeader title={item.label} subtitle={item.labelTh} actions={<Badge tone="lav">Planned · Phase {item.phase}</Badge>} />
      <Card>
        <p className="text-sm text-fog-300">{item.summary}</p>
        <p className="mt-4 text-xs font-medium uppercase tracking-wider text-fog-400">What this module will do</p>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-fog-300">
          {item.planned?.map((p) => <li key={p}>{p}</li>)}
        </ul>
        <p className="mt-5 text-xs text-fog-400">
          This module is not built yet, so it shows no data. See <code className="text-lav-300">docs/01-implementation-plan.md</code> for the roadmap.
        </p>
        <Link href="/dashboard" className="btn-ghost mt-4">Back to dashboard</Link>
      </Card>
    </>
  );
}
