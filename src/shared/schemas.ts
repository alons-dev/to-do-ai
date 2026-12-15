// Validation of what reaches the API (server only: zod is not bundled in the web).

import { z } from 'zod';
import { CLAUDE_MODELS, COMPLEXITY_KEYS, EFFORTS, GITHUB_LOGIN, ROLES, STATUSES } from './model';

export const level = z.number().int().min(0).max(3).nullable();
export const text = (max: number) => z.string().trim().min(1).max(max);
export const repo = z
  .string()
  .trim()
  .regex(/^[\w.-]+\/[\w.-]+$/, 'Usa el formato usuario/repositorio')
  .nullable();

export const projectInput = z.object({
  name: text(80),
  kind: z.enum(['code', 'life']).default('code'),
  repo: repo.optional(),
  description: z.string().trim().max(2000).nullable().optional(),
});
export const projectPatch = projectInput.partial();

export const sectionInput = z.object({ name: text(80) });
/** When creating a category, the status filter the web was on (without it, «Todas»). */
export const newSectionInput = sectionInput.extend({ status: z.enum(STATUSES).nullable().optional() });

/** What the owner can change on a task from the web. */
export const taskInput = z.object({
  text: text(2000),
  status: z.enum(STATUSES).optional(),
  p: level.optional(),
  c: level.optional(),
});
export const taskPatch = z.object({
  text: text(2000).optional(),
  status: z.enum(STATUSES).optional(),
  p: level.optional(),
  c: level.optional(),
  sectionId: z.number().int().positive().optional(),
});
/** Drag: target category and, optionally, the task it is dropped next to. */
export const taskMove = z.object({
  sectionId: z.number().int().positive(),
  anchor: z.object({ id: z.number().int().positive(), place: z.enum(['before', 'after']) }).optional(),
});
export const commentInput = z.object({ text: text(10000) });

/** Share a project with a GitHub user (accepted with @ or as a link to their profile). */
export const memberInput = z.object({
  role: z.enum(ROLES).default('editor'),
  login: z
    .string()
    .trim()
    .transform((v) => v.replace(/^https?:\/\/github\.com\//i, '').replace(/^@/, '').replace(/\/+$/, ''))
    .pipe(z.string().regex(GITHUB_LOGIN, 'Usuario de GitHub no válido')),
});
/** Presence: the task being edited (internal id), if any. */
export const presenceInput = z.object({ editing: z.number().int().positive().nullable().optional() });

export const roleInput = z.object({ role: z.enum(ROLES) });

/** Archive everything in Listo at once: the whole project or one category. */
export const archiveDoneInput = z.object({ sectionId: z.number().int().positive().optional() });

/** Model and effort for each complexity. */
const modelChoice = z.object({
  model: z.string().refine((id) => CLAUDE_MODELS.some((m) => m.id === id), 'Modelo desconocido'),
  effort: z.enum(EFFORTS).nullable(),
});
export const modelsInput = z.object(Object.fromEntries(COMPLEXITY_KEYS.map((k) => [k, modelChoice])) as Record<(typeof COMPLEXITY_KEYS)[number], typeof modelChoice>);
