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
  { entry: 'packages/sdk-rn/src/index.ts', outfile: 'dist-sdks/logbridge-rn.js', legacyJsc: true },
  { entry: 'packages/sdk-uniapp/src/index.ts', outfile: 'dist-sdks/logbridge-uniapp.js' },
  { entry: 'packages/sdk-web/src/index.ts', outfile: 'dist-sdks/logbridge-web.js' }
];

for (const t of targets) {
  const result = await esbuild.build({
    write: false,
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
  let code = result.outputFiles[0].text;
  if (t.legacyJsc) {
    // esbuild's object spread helper uses an ES2017 API missing in older Android JSC.
    // Patch only the local reference, leaving the host's Object untouched.
    code = code.replace('= Object.getOwnPropertyDescriptors;', `= Object.getOwnPropertyDescriptors || function (obj) {
  var descriptors = Object.create(null);
  var keys = Object.getOwnPropertyNames(obj);
  if (Object.getOwnPropertySymbols) keys = keys.concat(Object.getOwnPropertySymbols(obj));
  for (var i = 0; i < keys.length; i++) {
    var descriptor = Object.getOwnPropertyDescriptor(obj, keys[i]);
    if (descriptor) descriptors[keys[i]] = descriptor;
  }
  return descriptors;
};`);
  }
  fs.writeFileSync(path.join(rootDir, t.outfile), code);
  const sizeKb = (Buffer.byteLength(code) / 1024).toFixed(1);
  console.log(`Bundled ${t.outfile} (${sizeKb} KB)`);
}
