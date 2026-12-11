import { z } from "zod";

/**
 * Parameter schemas of the registered actions. Kept free of server-only imports so the visual builder
 * (browser) validates against exactly the same schemas as the engine (server).
 */
export const logParams = z.strictObject({ message: z.string().min(1).max(500) });

export const createTaskParams = z.strictObject({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  projectId: z.uuid().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  dueDate: z.iso.date().optional(),
});

export const runAgentParams = z.strictObject({
  agent: z.string().trim().min(2).max(60),
  instruction: z.string().trim().min(1).max(4000),
  brandId: z.uuid().optional(),
});

export type ParamRegistry = Record<string, { params: z.ZodType<unknown> }>;

export const ACTION_PARAM_SPECS: ParamRegistry = { log: { params: logParams }, create_task: { params: createTaskParams }, run_agent: { params: runAgentParams } };
