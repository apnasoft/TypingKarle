// Recovered prebuilt chunks carry the original build's __vite__mapDeps tables,
// whose un-hashed filenames (e.g. "./typing-engine-DEiMlmIA.js") do not exist
// in the Vite output. The old preload helper is redundant because Vite wraps
// every dynamic import with its own correctly-hashed preload helper, so the
// stale tables only cause 404 requests. Neutralize them to return [].
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = path.resolve(root, process.argv[2] || 'dist/assets');

const MAPDEPS_FN =
  /([A-Za-z_$][\w$]*)=\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)=\1,([A-Za-z_$][\w$]*)=\3\.f\|\|\(\3\.f=\[[^\]]*\]\)\)=>\2\.map\(([A-Za-z_$][\w$]*)=>\4\[\5\]\)/g;

let files = 0;
let replaced = 0;
for (const name of fs.readdirSync(dir)) {
  if (!name.endsWith('.js')) continue;
  const file = path.join(dir, name);
  const src = fs.readFileSync(file, 'utf8');
  let n = 0;
  const out = src.replace(MAPDEPS_FN, (_match, fnName) => {
    n += 1;
    return `${fnName}=()=>[]`;
  });
  if (n > 0) {
    fs.writeFileSync(file, out);
    files += 1;
    replaced += n;
    console.log(`[fix-mapdeps] ${name}: neutralized ${n} stale preload map(s)`);
  }
}
console.log(`[fix-mapdeps] done: ${replaced} map(s) in ${files} file(s)`);
