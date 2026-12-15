// Validación de lo que llega a la API (solo el servidor: zod no entra en la web).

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
/** Al crear una categoría, el estado del filtro en el que estaba la web (sin él, «Todas»). */
export const newSectionInput = sectionInput.extend({ status: z.enum(STATUSES).nullable().optional() });

/** Lo que el dueño puede cambiar de una tarea desde la web. */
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
/** Arrastrar: categoría de destino y, opcionalmente, la tarea junto a la que se suelta. */
export const taskMove = z.object({
  sectionId: z.number().int().positive(),
  anchor: z.object({ id: z.number().int().positive(), place: z.enum(['before', 'after']) }).optional(),
});
export const commentInput = z.object({ text: text(10000) });

/** Compartir un proyecto con un usuario de GitHub (se acepta con @ o como enlace a su perfil). */
export const memberInput = z.object({
  role: z.enum(ROLES).default('editor'),
  login: z
    .string()
    .trim()
    .transform((v) => v.replace(/^https?:\/\/github\.com\//i, '').replace(/^@/, '').replace(/\/+$/, ''))
    .pipe(z.string().regex(GITHUB_LOGIN, 'Usuario de GitHub no válido')),
});
/** Presencia: la tarea que se está editando (id interno), si hay alguna. */
export const presenceInput = z.object({ editing: z.number().int().positive().nullable().optional() });

export const roleInput = z.object({ role: z.enum(ROLES) });

/** Archivar de una vez lo que está en Listo: todo el proyecto o una categoría. */
export const archiveDoneInput = z.object({ sectionId: z.number().int().positive().optional() });

/** Modelo y esfuerzo para cada complejidad. */
const modelChoice = z.object({
  model: z.string().refine((id) => CLAUDE_MODELS.some((m) => m.id === id), 'Modelo desconocido'),
  effort: z.enum(EFFORTS).nullable(),
});
export const modelsInput = z.object(Object.fromEntries(COMPLEXITY_KEYS.map((k) => [k, modelChoice])) as Record<(typeof COMPLEXITY_KEYS)[number], typeof modelChoice>);
