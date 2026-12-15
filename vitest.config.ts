import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Migration files are imported as text, as wrangler does (`rules` in wrangler.jsonc).
  plugins: [{ name: 'sql-as-text', transform: (code, id) => (id.endsWith('.sql') ? `export default ${JSON.stringify(code)};` : undefined) }],
  test: { root: '.', include: ['test/**/*.test.ts'] },
});
