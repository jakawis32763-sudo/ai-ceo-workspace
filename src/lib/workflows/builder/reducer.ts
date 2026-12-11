import { ACTION_CATALOG } from "./catalog";
import {
  RETRY_DEFAULTS, allActionNodes, emptyCond,
  type ActionNode, type BranchNode, type BuilderGraph, type GraphNode, type TriggerModel,
} from "./model";

export type Where = { container: "root" } | { container: string; lane: "then" | "else" };

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

function nextId(g: BuilderGraph, prefix: string): string {
  const ids = new Set<string>([...g.nodes.map((n) => n.id), ...allActionNodes(g).map((n) => n.id)]);
  let i = 1;
  while (ids.has(`${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}

export function uniqueKey(g: BuilderGraph, base: string): string {
  const keys = new Set(allActionNodes(g).map((n) => n.key));
  const root = base.replace(/[^a-z0-9_]/g, "_").replace(/^[^a-z]+/, "step_").slice(0, 34) || "step";
  let i = 1;
  while (keys.has(`${root}_${i}`)) i++;
  return `${root}_${i}`;
}

export function newAction(g: BuilderGraph, action: string): ActionNode {
  const info = ACTION_CATALOG[action];
  const params: Record<string, string> = {};
  info?.fields.forEach((f) => { params[f.name] = ""; });
  return { id: nextId(g, "a"), type: "action", key: uniqueKey(g, action), action, params, ...RETRY_DEFAULTS };
}

export function newBranch(g: BuilderGraph): BranchNode {
  return { id: nextId(g, "b"), type: "branch", label: "If / else", cond: emptyCond(), then: [], else: [] };
}

function listFor(g: BuilderGraph, w: Where): GraphNode[] | ActionNode[] {
  if (w.container === "root") return g.nodes;
  const b = g.nodes.find((n) => n.id === w.container && n.type === "branch") as BranchNode | undefined;
  if (!b) throw new Error("branch not found");
  return b[(w as { lane: "then" | "else" }).lane];
}

export function insertNode(g: BuilderGraph, w: Where, index: number, node: GraphNode): BuilderGraph {
  const out = clone(g);
  if (node.type === "branch" && w.container !== "root") throw new Error("branches cannot be nested");
  const list = listFor(out, w) as GraphNode[];
  list.splice(Math.max(0, Math.min(index, list.length)), 0, clone(node));
  return out;
}

function locate(g: BuilderGraph, id: string): { list: GraphNode[]; index: number } | null {
  let i = g.nodes.findIndex((n) => n.id === id);
  if (i >= 0) return { list: g.nodes, index: i };
  for (const n of g.nodes) {
    if (n.type !== "branch") continue;
    for (const lane of [n.then, n.else]) { i = lane.findIndex((x) => x.id === id); if (i >= 0) return { list: lane, index: i }; }
  }
  return null;
}

export function removeNode(g: BuilderGraph, id: string): BuilderGraph {
  const out = clone(g);
  const at = locate(out, id);
  if (at) at.list.splice(at.index, 1);
  return out;
}

export function moveNode(g: BuilderGraph, id: string, delta: -1 | 1): BuilderGraph {
  const out = clone(g);
  const at = locate(out, id);
  if (!at) return out;
  const j = at.index + delta;
  if (j < 0 || j >= at.list.length) return out;
  [at.list[at.index], at.list[j]] = [at.list[j], at.list[at.index]];
  return out;
}

/** Moves a step to the other lane of its branch (then <-> else). */
export function flipLane(g: BuilderGraph, id: string): BuilderGraph {
  const out = clone(g);
  for (const n of out.nodes) {
    if (n.type !== "branch") continue;
    for (const [from, to] of [[n.then, n.else], [n.else, n.then]] as const) {
      const i = from.findIndex((x) => x.id === id);
      if (i >= 0) { to.push(from.splice(i, 1)[0]); return out; }
    }
  }
  return out;
}

export function updateNode(g: BuilderGraph, id: string, patch: Partial<ActionNode> | Partial<BranchNode>): BuilderGraph {
  const out = clone(g);
  const at = locate(out, id);
  if (at) at.list[at.index] = { ...at.list[at.index], ...clone(patch) } as GraphNode;
  return out;
}

export function setTrigger(g: BuilderGraph, t: TriggerModel): BuilderGraph {
  return { ...clone(g), trigger: clone(t) };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Renames a step key and rewrites every {{steps.old...}} reference / condition path that used it. */
export function renameKey(g: BuilderGraph, id: string, newKey: string): BuilderGraph {
  const out = clone(g);
  const node = allActionNodes(out).find((n) => n.id === id);
  if (!node) return out;
  const old = node.key;
  node.key = newKey;
  const re = new RegExp(`(\\{\\{\\s*steps\\.)${esc(old)}(?=[.}\\s])`, "g");
  const pathRe = new RegExp(`^steps\\.${esc(old)}(?=\\.|$)`);
  const fixCond = (c?: { leaves: { ref: string }[] }) => c?.leaves.forEach((l) => { l.ref = l.ref.replace(pathRe, `steps.${newKey}`); });
  for (const n of allActionNodes(out)) {
    for (const k of Object.keys(n.params)) n.params[k] = n.params[k].replace(re, `$1${newKey}`);
    fixCond(n.when);
  }
  for (const n of out.nodes) if (n.type === "branch") fixCond(n.cond);
  return out;
}
