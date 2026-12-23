import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const app = process.argv[2];
if (!['api', 'worker'].includes(app)) throw new Error('Usage: build-node.mjs <api|worker>');
const root = new URL('..', import.meta.url).pathname;
const { version } = JSON.parse(readFileSync(`${root}package.json`, 'utf8'));
// Workspace packages are bundled as source. Everything from npm stays external and is installed normally.
await build({
  entryPoints: [`${root}apps/${app}/src/main.ts`],
  outfile: `${root}apps/${app}/dist/main.js`,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  logLevel: 'info',
  define: { 'process.env.APP_VERSION': JSON.stringify(version) },
  plugins: [
    {
      name: 'externalize-npm',
      setup: (b) =>
        b.onResolve({ filter: /^[^./]/ }, (a) =>
          a.kind === 'entry-point' || a.path.startsWith('@talentflow/') ? undefined : { path: a.path, external: true },
        ),
    },
  ],
});
