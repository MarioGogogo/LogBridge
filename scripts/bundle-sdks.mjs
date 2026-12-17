import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pnpmDir = path.join(rootDir, 'node_modules/.pnpm');
const esbuildDir = fs.readdirSync(pnpmDir).find((d) => d.startsWith('esbuild@'));
if (!esbuildDir) {
  throw new Error('esbuild not found in node_modules/.pnpm');
}

const esbuildMod = await import(
  pathToFileURL(path.join(pnpmDir, esbuildDir, 'node_modules/esbuild/lib/main.js')).href
);
const esbuild = esbuildMod.default || esbuildMod;

const outDir = path.join(rootDir, 'dist-sdks');
fs.mkdirSync(outDir, { recursive: true });

const targets = [
  { entry: 'packages/sdk-rn/src/index.ts', outfile: 'dist-sdks/logbridge-rn.js' },
  { entry: 'packages/sdk-uniapp/src/index.ts', outfile: 'dist-sdks/logbridge-uniapp.js' },
  { entry: 'packages/sdk-web/src/index.ts', outfile: 'dist-sdks/logbridge-web.js' }
];

for (const t of targets) {
  await esbuild.build({
    entryPoints: [path.join(rootDir, t.entry)],
    outfile: path.join(rootDir, t.outfile),
    bundle: true,
    format: 'esm',
    target: 'es2015',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    banner: {
      js: '// LogBridge Standalone SDK (Zero Dependencies — copy directly into your app project)'
    }
  });
  const sizeKb = (fs.statSync(path.join(rootDir, t.outfile)).size / 1024).toFixed(1);
  console.log(`Bundled ${t.outfile} (${sizeKb} KB)`);
}
