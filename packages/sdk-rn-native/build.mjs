import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Compile the JS SDK and its public types together from workspace sources.
// Neither Metro nor the consumer's type checker should need workspace packages.
const root = path.dirname(fileURLToPath(import.meta.url));
const config = ts.getParsedCommandLineOfConfigFile(path.join(root, 'tsconfig.json'), {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic(diagnostic) {
    throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
  }
});
const program = ts.createProgram(config.fileNames, config.options);
const output = program.emit(undefined, (file, contents) => {
  const local = contents.replace(/(['"])@logbridge\/(sdk-core|protocol)\1/g, (_, quote, pkg) => {
    const target = path.join(root, 'dist', pkg, 'src', 'index.js');
    const relative = path.relative(path.dirname(file), target).split(path.sep).join('/');
    return quote + relative + quote;
  });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, local);
});
const diagnostics = [...config.errors, ...output.diagnostics];
if (diagnostics.length || output.emitSkipped) {
  throw new Error(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: name => name,
    getCurrentDirectory: () => root,
    getNewLine: () => '\n'
  }));
}
