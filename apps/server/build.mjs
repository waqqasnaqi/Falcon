// Puts the server and every library it uses in one file, so that nothing has to be installed where Falcon runs.
import { rmSync } from 'node:fs';
import { build } from 'esbuild';

process.chdir(import.meta.dirname);
rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/main.ts', 'src/reset-password.ts'], outdir: 'dist',
  bundle: true, platform: 'node', format: 'esm', target: 'node22', sourcemap: true, legalComments: 'linked', logLevel: 'info',
  // Some libraries still load Node.js modules with require, which a module file does not have by itself.
  banner: { js: "import { createRequire as falconRequire } from 'node:module'; const require = falconRequire(import.meta.url);" },
});
