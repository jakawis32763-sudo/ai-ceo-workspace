import { ActionForm, Checkbox, Field, SubmitButton } from "@/components/forms";
import { PRIORITIES, WORK_STATUSES, priorityLabel, workStatusLabel } from "@/lib/labels";
import type { Brand, Client, Project, Workspace } from "@/lib/types";
import { createProject, createTask } from "./actions";

const prio = PRIORITIES.map((p) => ({ value: p, label: priorityLabel[p] }));
const wsOpts = (ws: Workspace[]) => ws.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }));

export function ProjectForm({ workspaces, clients, brands, defaultWs }: { workspaces: Workspace[]; clients: Client[]; brands: Brand[]; defaultWs?: string }) {
  const code = (id: string) => workspaces.find((w) => w.id === id)?.code;
  return (
    <ActionForm action={createProject} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
      <Field name="workspace_id" label="Workspace" required defaultValue={defaultWs} options={wsOpts(workspaces)} />
      <Field name="name" label="Project name" required />
      <Field name="client_id" label="Client" options={[{ value: "", label: "—" }, ...clients.map((c) => ({ value: c.id, label: `${code(c.workspace_id)} · ${c.name}` }))]} />
      <Field name="brand_id" label="Brand" options={[{ value: "", label: "—" }, ...brands.filter((b) => b.status === "active").map((b) => ({ value: b.id, label: `${code(b.workspace_id)} · ${b.name}` }))]} />
      <Field name="status" label="Status" defaultValue="new" options={WORK_STATUSES.map((s) => ({ value: s, label: workStatusLabel[s] }))} />
      <Field name="priority" label="Priority" defaultValue="medium" options={prio} />
      <Field name="start_date" label="Start" type="date" />
      <Field name="due_date" label="Deadline" type="date" />
      <Field name="budget" label="Budget (THB)" type="number" step="0.01" />
      <div className="flex items-end pb-2"><Checkbox name="is_recurring" label="Monthly recurring contract" /></div>
      <Field name="description" label="Brief" textarea className="sm:col-span-2" />
      <div className="sm:col-span-2"><SubmitButton>Create project</SubmitButton></div>
    </ActionForm>
  );
}

export function TaskForm({ workspaces, projects, defaultWs }: { workspaces: Workspace[]; projects: Project[]; defaultWs?: string }) {
  const code = (id: string) => workspaces.find((w) => w.id === id)?.code;
  return (
    <ActionForm action={createTask} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
      <Field name="title" label="Task" required className="sm:col-span-2" />
      <Field name="project_id" label="Project" hint="Workspace follows the project"
        options={[{ value: "", label: "— No project —" }, ...projects.map((p) => ({ value: p.id, label: `${code(p.workspace_id)} · ${p.name}` }))]} />
      <Field name="workspace_id" label="Workspace (if no project)" defaultValue={defaultWs} options={wsOpts(workspaces)} />
      <Field name="due_date" label="Due" type="date" />
      <Field name="priority" label="Priority" defaultValue="medium" options={prio} />
      <Field name="est_minutes" label="Estimate (minutes)" type="number" />
      <Field name="status" label="Status" defaultValue="new" options={WORK_STATUSES.map((s) => ({ value: s, label: workStatusLabel[s] }))} />
      <div className="sm:col-span-2"><SubmitButton>Add task</SubmitButton></div>
    </ActionForm>
  );
}
