import { describe, expect, it } from 'vitest';
import { can, canAssign, DEFAULT_MODELS, modelFor, parseActor, parseMarkdown, slug, toMarkdown, type ProjectDetail } from '../src/shared/model';
import { memberInput, projectInput, taskPatch } from '../src/shared/schemas';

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
        status: null,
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

describe('proyectos compartidos', () => {
  it('el Markdown dice con quién se comparte y de quién es cada comentario', () => {
    const shared: ProjectDetail = {
      project: { id: 'viaje', name: 'Viaje', kind: 'life', repo: null, description: null, position: 1, createdAt: 0, updatedAt: 0 },
      members: [{ login: 'ana', role: 'editor' }],
      sections: [
        {
          id: 1,
          name: 'Tareas',
          status: null,
          position: 1,
          tasks: [
            {
              id: 1, number: 1, sectionId: 1, text: 'Hotel', status: 'todo', p: null, c: null, rp: null, rc: null, createdBy: 'user', createdAt: 0, updatedAt: 0,
              comments: [
                { id: 1, author: 'user', login: null, text: 'Mío (antiguo)', createdAt: 0 },
                { id: 2, author: 'user', login: 'ana', text: 'De Ana', createdAt: 0 },
                { id: 3, author: 'agent', login: 'ana', text: 'Del Claude de Ana', createdAt: 0 },
              ],
            },
          ],
        },
      ],
    };
    const md = toMarkdown(shared, { owner: 'alons-dev' });
    expect(md).toContain('compartido: @alons-dev (dueño), @ana (editor)');
    expect(md).toContain('  - @alons-dev: Mío (antiguo)');
    expect(md).toContain('  - @ana: De Ana');
    expect(md).toContain('  - Claude (@ana): Del Claude de Ana');
    expect(parseMarkdown(md).sections[0].tasks[0].comments[2]).toEqual({ author: 'agent', text: 'Del Claude de Ana' });
  });

  it('quién hizo el último cambio', () => {
    expect(parseActor('ana/agent')).toEqual({ login: 'ana', agent: true });
    expect(parseActor('ana')).toEqual({ login: 'ana', agent: false });
    expect(parseActor(null)).toEqual({ login: null, agent: false });
  });

  it('acepta usuarios de GitHub con @ o como enlace', () => {
    expect(memberInput.parse({ login: ' @Ana-B ' }).login).toBe('Ana-B');
    expect(memberInput.parse({ login: 'https://github.com/ana/' }).login).toBe('ana');
    expect(memberInput.safeParse({ login: 'a--b' }).success).toBe(false);
    expect(memberInput.safeParse({ login: 'x'.repeat(40) }).success).toBe(false);
  });
});

describe('roles', () => {
  it('cada rol puede lo suyo', () => {
    expect((['idea', 'edit', 'delete', 'manage', 'share', 'destroy'] as const).map((c) => [can('feedback', c), can('editor', c), can('admin', c), can('owner', c)])).toEqual([
      [true, true, true, true],
      [false, true, true, true],
      [false, false, true, true],
      [false, false, true, true],
      [false, false, true, true],
      [false, false, false, true],
    ]);
  });
  it('el admin comparte hasta admin; el propietario, todo', () => {
    expect(canAssign('admin', 'admin')).toBe(true);
    expect(canAssign('admin', 'owner')).toBe(false);
    expect(canAssign('owner', 'owner')).toBe(true);
    expect(canAssign('editor', 'feedback')).toBe(false);
  });
});

describe('modelos por complejidad', () => {
  it('usa lo que elija el dueño', () => {
    const models = { ...DEFAULT_MODELS, '2': { model: 'claude-fable-5-2', effort: 'xhigh' as const } };
    expect(modelFor(2, models)).toBe('Fable 5.2 · esfuerzo muy alto');
    expect(modelFor(0, models)).toBe('Haiku 5.5');
  });
});

describe('slug', () => {
  it('no usa rutas de la app', () => {
    expect(slug('API', [])).toBe('api-2');
    expect(slug('Auth', [])).toBe('auth-2');
  });

  it('quita acentos y no repite', () => {
    expect(slug('Mi Huerta Ecológica!', [])).toBe('mi-huerta-ecologica');
    expect(slug('Colony Tracker', ['colony-tracker', 'colony-tracker-2'])).toBe('colony-tracker-3');
    expect(slug('¿?', [])).toBe('proyecto');
  });
});

describe('modelFor', () => {
  it('usa la complejidad del dueño y, sin ella, Opus medio', () => {
    expect([null, 0, 1, 2, 3].map((c) => modelFor(c))).toEqual([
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
