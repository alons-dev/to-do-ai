import { describe, expect, it } from 'vitest';
import { modelFor, parseMarkdown, slug, toMarkdown, type ProjectDetail } from '../src/shared/model';
import { projectInput, taskPatch } from '../src/shared/schemas';

describe('parseMarkdown', () => {
  it('lee categorías, estados, niveles y comentarios (los de Claude son del agente)', () => {
    const doc = parseMarkdown(
      [
        '# TODO — Proyecto',
        '- [ ] ignorada: está antes de la primera categoría',
        '## Features',
        '',
        '- [~] Revisar PR <!-- p=0 rc=1 -->',
        '  - Nota mía',
        '  - Claude: Hecho en la PR #6',
        '- [x] Lista',
        '- [a] Archivada <!-- p=9 -->',
        '## Ideas',
        '* [ ] Otra',
      ].join('\r\n'),
    );
    expect(doc.sections.map((s) => s.name)).toEqual(['Features', 'Ideas']);
    const [review, ready, archived] = doc.sections[0].tasks;
    expect(review).toEqual({
      status: 'doing',
      text: 'Revisar PR',
      p: 0,
      c: null,
      rp: null,
      rc: 1,
      comments: [
        { author: 'user', text: 'Nota mía' },
        { author: 'agent', text: 'Hecho en la PR #6' },
      ],
    });
    expect(ready.status).toBe('done');
    expect(archived).toMatchObject({ status: 'archived', p: null });
    expect(doc.sections[1].tasks[0].text).toBe('Otra');
  });
});

describe('toMarkdown', () => {
  const detail: ProjectDetail = {
    project: { id: 'huerta', name: 'Huerta', kind: 'life', repo: null, description: 'Bancal de 2×1 m', position: 1, createdAt: 0, updatedAt: 0 },
    sections: [
      {
        id: 1,
        name: 'Riego',
        position: 1,
        tasks: [
          { id: 103, number: 3, sectionId: 1, text: '¿Cada cuánto riego?', status: 'todo', p: null, c: 0, rp: 2, rc: null, createdBy: 'user', createdAt: 0, updatedAt: 0, comments: [{ id: 1, author: 'agent', text: 'Cada 2 días\nen verano', createdAt: 0 }] },
          { id: 104, number: 4, sectionId: 1, text: 'Vieja', status: 'archived', p: null, c: null, rp: null, rc: null, createdBy: 'user', createdAt: 0, updatedAt: 0, comments: [] },
          { id: 105, number: 5, sectionId: 1, text: 'Goteo con sensor', status: 'idea', p: 3, c: null, rp: null, rc: null, createdBy: 'user', createdAt: 0, updatedAt: 0, comments: [] },
        ],
      },
    ],
  };

  it('da al agente ids, niveles, modelo y comentarios; oculta archivadas', () => {
    const md = toMarkdown(detail, { models: true });
    expect(md).toContain('proyecto personal (sin repo)');
    expect(md).toContain('Bancal de 2×1 m');
    expect(md).toContain('- [ ] #3 ¿Cada cuánto riego? <!-- c=0 rp=2 --> (modelo: Haiku 5.5)');
    expect(md).toContain('  - Claude: Cada 2 días en verano');
    expect(md).not.toContain('Vieja');
    expect(md).toContain('- [?] #5 Goteo con sensor <!-- p=3 -->\n'); // idea: sin modelo, aún no se trabaja
    expect(toMarkdown(detail, { archived: true })).toContain('- [a] #4 Vieja');
  });

  it('vuelve a leerse igual', () => {
    const back = parseMarkdown(toMarkdown(detail, { archived: true }));
    expect(back.sections[0].tasks.map((t) => [t.status, t.c, t.rp])).toEqual([
      ['todo', 0, 2],
      ['archived', null, null],
      ['idea', null, null],
    ]);
  });
});

describe('slug', () => {
  it('quita acentos y no repite', () => {
    expect(slug('Mi Huerta Ecológica!', [])).toBe('mi-huerta-ecologica');
    expect(slug('Colony Tracker', ['colony-tracker', 'colony-tracker-2'])).toBe('colony-tracker-3');
    expect(slug('¿?', [])).toBe('proyecto');
  });
});

describe('modelFor', () => {
  it('usa la complejidad del dueño y, sin ella, Opus medio', () => {
    expect([null, 0, 1, 2, 3].map(modelFor)).toEqual([
      'Opus 5.5 · esfuerzo medio',
      'Haiku 5.5',
      'Sonnet 5.5',
      'Opus 5.5 · esfuerzo alto',
      'Opus 5.5 · esfuerzo máximo',
    ]);
  });
});

describe('validación', () => {
  it('acepta repos owner/name y rechaza lo demás', () => {
    expect(projectInput.parse({ name: ' Huerta ', kind: 'life' })).toEqual({ name: 'Huerta', kind: 'life' });
    expect(projectInput.safeParse({ name: 'x', repo: 'alons-dev/colony-tracker' }).success).toBe(true);
    expect(projectInput.safeParse({ name: 'x', repo: 'https://evil' }).success).toBe(false);
  });

  it('niveles de 0 a 3 y estados conocidos', () => {
    expect(taskPatch.safeParse({ p: 3, c: null }).success).toBe(true);
    expect(taskPatch.safeParse({ p: 4 }).success).toBe(false);
    expect(taskPatch.safeParse({ status: 'blocked' }).success).toBe(false);
    expect(taskPatch.safeParse({ status: 'idea' }).success).toBe(true);
  });
});
