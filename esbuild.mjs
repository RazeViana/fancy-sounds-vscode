import esbuild from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');
const projectRoot = dirname(fileURLToPath(import.meta.url));

const ctx = await esbuild.context({
  absWorkingDir: projectRoot,
  entryPoints: [join(projectRoot, 'src', 'extension.ts')],
  bundle: true,
  outfile: join(projectRoot, 'dist', 'extension.js'),
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: !production,
  minify: production,
});

if (watch) {
  await ctx.watch();
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
