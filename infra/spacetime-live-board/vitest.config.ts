import { defineConfig } from 'vitest/config';
import { spacetimedbModuleTestPlugin } from 'spacetimedb/server/test-utils/vitest';

export default defineConfig({
  plugins: [spacetimedbModuleTestPlugin()],
  // *.vitest.ts, not *.test.ts: the repository's `bun test` must not collect these, which need SpacetimeDB's test host.
  test: { include: ['test/**/*.vitest.ts'] },
});
