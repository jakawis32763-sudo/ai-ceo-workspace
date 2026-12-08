import { ActionForm, Checkbox, Field, SubmitButton } from "@/components/forms";
import { EVENT_KINDS, EVENT_REPEATS, eventKindLabel, eventRepeatLabel } from "@/lib/labels";
import type { Brand, Workspace } from "@/lib/types";
import { createEvent } from "./actions";

export function EventForm({ workspaces, brands, defaultWs, defaultDate }: { workspaces: Workspace[]; brands: Brand[]; defaultWs?: string; defaultDate: string }) {
  const code = (id: string) => workspaces.find((w) => w.id === id)?.code;
  return (
    <ActionForm action={createEvent} resetOnSuccess className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
      <Field name="title" label="Title" required />
      <Field name="workspace_id" label="Workspace" required defaultValue={defaultWs} options={workspaces.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))} />
      <Field name="kind" label="Type" defaultValue="meeting" options={EVENT_KINDS.map((k) => ({ value: k, label: eventKindLabel[k] }))} />
      <Field name="brand_id" label="Brand" options={[{ value: "", label: "—" }, ...brands.map((b) => ({ value: b.id, label: `${code(b.workspace_id)} · ${b.name}` }))]} />
      <Field name="date" label="Date" type="date" required defaultValue={defaultDate} />
      <div className="flex items-end pb-2"><Checkbox name="all_day" label="All day" /></div>
      <Field name="start_time" label="Start" type="time" />
      <Field name="end_time" label="End" type="time" />
      <Field name="location" label="Location" />
      <Field name="repeat" label="Repeat" defaultValue="none" options={EVENT_REPEATS.map((r) => ({ value: r, label: eventRepeatLabel[r] }))} />
      <Field name="repeat_until" label="Repeat until" type="date" hint="Optional" />
      <Field name="notes" label="Notes" textarea />
      <div><SubmitButton>Add event</SubmitButton></div>
    </ActionForm>
  );
}
