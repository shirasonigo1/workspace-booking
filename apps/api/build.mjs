// Bundles the API and the workspace's own TypeScript (incl. @wb/shared and the generated Prisma
// client). Third-party packages stay external: the Docker image installs them, and on Vercel the
// function's file tracing picks them up from node_modules.
//  - dist/main.js: the long-running server (Docker, `npm start`).
//  - server.mjs:   the Vercel entry (ADR-0014/0016). Vercel's Express preset finds `server.mjs`
//    and serves its default export as one function. We hand it JavaScript because its own
//    TypeScript check ignores our tsconfig (no strict null checks) and rejects valid code.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
// Workspace packages (@wb/*) ship TypeScript source, so they are bundled, not external.
const external = Object.keys(pkg.dependencies ?? {}).filter((d) => !d.startsWith('@wb/'));

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  external,
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
};
await build({ ...common, entryPoints: ['src/main.ts'], outfile: 'dist/main.js' });
await build({ ...common, entryPoints: ['src/vercel.ts'], outfile: 'server.mjs' });
console.log('built dist/main.js and server.mjs');
