import { describe, expect, it } from 'vitest';
import { can, canAssign, DEFAULT_MODELS, modelFor, parseActor, parseMarkdown, slug, toMarkdown, type ProjectDetail } from '../src/shared/model';
import { memberInput, projectInput, taskPatch } from '../src/shared/schemas';

describe('parseMarkdown', () => {
  it('reads categories, statuses, levels and comments (Claude comments are the agent)', () => {
    const doc = parseMarkdown(
      [
        '# TODO — Project',
        '- [ ] ignored: it comes before the first category',
        '## Features',
        '',
        '- [~] Review PR <!-- p=0 rc=1 -->',
        '  - My note',
        '  - Claude: Done in PR #6',
        '- [x] Finished',
        '- [a] Archived <!-- p=9 -->',
        '## Ideas',
        '* [ ] Another',
      ].join('\r\n'),
    );
    expect(doc.sections.map((s) => s.name)).toEqual(['Features', 'Ideas']);
    const [review, ready, archived] = doc.sections[0].tasks;
    expect(review).toEqual({
      status: 'doing',
      text: 'Review PR',
      p: 0,
      c: null,
      rp: null,
      rc: 1,
      comments: [
        { author: 'user', text: 'My note' },
        { author: 'agent', text: 'Done in PR #6' },
      ],
    });
    expect(ready.status).toBe('done');
    expect(archived).toMatchObject({ status: 'archived', p: null });
    expect(doc.sections[1].tasks[0].text).toBe('Another');
  });
});

describe('toMarkdown', () => {
  const detail: ProjectDetail = {
    project: { id: 'garden', name: 'Garden', kind: 'life', repo: null, description: 'A 2×1 m raised bed', position: 1, createdAt: 0, updatedAt: 0 },
    sections: [
      {
        id: 1,
        name: 'Watering',
        status: null,
        position: 1,
        tasks: [
          { id: 103, number: 3, sectionId: 1, text: 'How often should I water?', status: 'todo', p: null, c: 0, rp: 2, rc: null, createdBy: 'user', createdAt: 0, updatedAt: 0, comments: [{ id: 1, author: 'agent', text: 'Every 2 days\nin summer', createdAt: 0 }] },
          { id: 104, number: 4, sectionId: 1, text: 'Old one', status: 'archived', p: null, c: null, rp: null, rc: null, createdBy: 'user', createdAt: 0, updatedAt: 0, comments: [] },
          { id: 105, number: 5, sectionId: 1, text: 'Drip irrigation with a sensor', status: 'idea', p: 3, c: null, rp: null, rc: null, createdBy: 'user', createdAt: 0, updatedAt: 0, comments: [] },
        ],
      },
    ],
  };

  it('gives the agent ids, levels, model and comments; hides archived tasks', () => {
    const md = toMarkdown(detail, { models: true });
    expect(md).toContain('personal project (no repo)');
    expect(md).toContain('A 2×1 m raised bed');
    expect(md).toContain('- [ ] #3 How often should I water? <!-- c=0 rp=2 --> (model: Haiku 5.5)');
    expect(md).toContain('  - Claude: Every 2 days in summer');
    expect(md).not.toContain('Old one');
    expect(md).toContain('- [?] #5 Drip irrigation with a sensor <!-- p=3 -->\n'); // idea: no model, not worked on yet
    expect(toMarkdown(detail, { archived: true })).toContain('- [a] #4 Old one');
  });

  it('round-trips', () => {
    const back = parseMarkdown(toMarkdown(detail, { archived: true }));
    expect(back.sections[0].tasks.map((t) => [t.status, t.c, t.rp])).toEqual([
      ['todo', 0, 2],
      ['archived', null, null],
      ['idea', null, null],
    ]);
  });
});

describe('shared projects', () => {
  it('says who the project is shared with and who wrote each comment', () => {
    const shared: ProjectDetail = {
      project: { id: 'trip', name: 'Trip', kind: 'life', repo: null, description: null, position: 1, createdAt: 0, updatedAt: 0 },
      members: [{ login: 'ana', role: 'editor' }],
      sections: [
        {
          id: 1,
          name: 'Tasks',
          status: null,
          position: 1,
          tasks: [
            {
              id: 1, number: 1, sectionId: 1, text: 'Hotel', status: 'todo', p: null, c: null, rp: null, rc: null, createdBy: 'user', createdAt: 0, updatedAt: 0,
              comments: [
                { id: 1, author: 'user', login: null, text: 'Mine (older)', createdAt: 0 },
                { id: 2, author: 'user', login: 'ana', text: 'From Ana', createdAt: 0 },
                { id: 3, author: 'agent', login: 'ana', text: "From Ana's Claude", createdAt: 0 },
              ],
            },
          ],
        },
      ],
    };
    const md = toMarkdown(shared, { owner: 'alons-dev' });
    expect(md).toContain('shared: @alons-dev (owner), @ana (editor)');
    expect(md).toContain('  - @alons-dev: Mine (older)');
    expect(md).toContain('  - @ana: From Ana');
    expect(md).toContain("  - Claude (@ana): From Ana's Claude");
    expect(parseMarkdown(md).sections[0].tasks[0].comments[2]).toEqual({ author: 'agent', text: "From Ana's Claude" });
  });

  it('parses who made the last change', () => {
    expect(parseActor('ana/agent')).toEqual({ login: 'ana', agent: true });
    expect(parseActor('ana')).toEqual({ login: 'ana', agent: false });
    expect(parseActor(null)).toEqual({ login: null, agent: false });
  });

  it('accepts GitHub users with @ or as a profile link', () => {
    expect(memberInput.parse({ login: ' @Ana-B ' }).login).toBe('Ana-B');
    expect(memberInput.parse({ login: 'https://github.com/ana/' }).login).toBe('ana');
    expect(memberInput.safeParse({ login: 'a--b' }).success).toBe(false);
    expect(memberInput.safeParse({ login: 'x'.repeat(40) }).success).toBe(false);
  });
});

describe('roles', () => {
  it('gives each role its capabilities', () => {
    expect((['idea', 'edit', 'delete', 'manage', 'share', 'destroy'] as const).map((c) => [can('feedback', c), can('editor', c), can('admin', c), can('owner', c)])).toEqual([
      [true, true, true, true],
      [false, true, true, true],
      [false, false, true, true],
      [false, false, true, true],
      [false, false, true, true],
      [false, false, false, true],
    ]);
  });
  it('lets admins share up to admin and owners share any role', () => {
    expect(canAssign('admin', 'admin')).toBe(true);
    expect(canAssign('admin', 'owner')).toBe(false);
    expect(canAssign('owner', 'owner')).toBe(true);
    expect(canAssign('editor', 'feedback')).toBe(false);
  });
});

describe('models by complexity', () => {
  it('uses what the owner picks', () => {
    const models = { ...DEFAULT_MODELS, '2': { model: 'claude-fable-5-2', effort: 'xhigh' as const } };
    expect(modelFor(2, models)).toBe('Fable 5.2 · extra high effort');
    expect(modelFor(0, models)).toBe('Haiku 5.5');
  });
});

describe('slug', () => {
  it('avoids app routes', () => {
    expect(slug('API', [])).toBe('api-2');
    expect(slug('Auth', [])).toBe('auth-2');
  });

  it('strips accents and avoids duplicates', () => {
    expect(slug('Café Ünïcode Garden!', [])).toBe('cafe-unicode-garden');
    expect(slug('Web Shop', ['web-shop', 'web-shop-2'])).toBe('web-shop-3');
    expect(slug('¿?', [])).toBe('project');
  });
});

describe('modelFor', () => {
  it('uses the owner complexity and, without it, Opus medium', () => {
    expect([null, 0, 1, 2, 3].map((c) => modelFor(c))).toEqual([
      'Opus 5.5 · medium effort',
      'Haiku 5.5',
      'Sonnet 5.5',
      'Opus 5.5 · high effort',
      'Opus 5.5 · max effort',
    ]);
  });
});

describe('validation', () => {
  it('accepts owner/name repos and rejects the rest', () => {
    expect(projectInput.parse({ name: ' Garden ', kind: 'life' })).toEqual({ name: 'Garden', kind: 'life' });
    expect(projectInput.safeParse({ name: 'x', repo: 'alons-dev/to-do-ai' }).success).toBe(true);
    expect(projectInput.safeParse({ name: 'x', repo: 'https://evil' }).success).toBe(false);
  });

  it('accepts levels 0 to 3 and known statuses', () => {
    expect(taskPatch.safeParse({ p: 3, c: null }).success).toBe(true);
    expect(taskPatch.safeParse({ p: 4 }).success).toBe(false);
    expect(taskPatch.safeParse({ status: 'blocked' }).success).toBe(false);
    expect(taskPatch.safeParse({ status: 'idea' }).success).toBe(true);
  });
});
