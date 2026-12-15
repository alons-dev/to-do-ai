/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, statements } from '../src/worker/migrate';

describe('migrations', () => {
  it('bundles every file in migrations/, in order', () => {
    const files = Object.keys(import.meta.glob('../migrations/*.sql')).map((p) => p.split('/').pop()).sort();
    expect(MIGRATIONS.map(([name]) => name)).toEqual(files);
  });

  it('splits a file into statements without comments', () => {
    const sql = '-- a comment; with a semicolon\nCREATE TABLE a (\n  x INTEGER -- inline\n);\r\nINSERT INTO a VALUES (1);\n';
    expect(statements(sql)).toEqual(['CREATE TABLE a (\n  x INTEGER \n)', 'INSERT INTO a VALUES (1)']);
  });

  it('finds statements in every real migration', () => {
    for (const [, sql] of MIGRATIONS) expect(statements(sql).length).toBeGreaterThan(0);
  });
});
