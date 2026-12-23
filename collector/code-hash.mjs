// One hash over the files of an extension folder: tells whether two checks ran on exactly the same code.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['node_modules', 'test', 'scripts', '.git', 'package.json', 'package-lock.json']);

export function codeHash(dir) {
  const h = createHash('sha256');
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!rel && SKIP.has(e.name)) continue;
      const name = rel + e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), name + '/');
      else h.update(name + '\0').update(fs.readFileSync(path.join(d, e.name))).update('\0');
    }
  };
  walk(dir, '');
  return h.digest('hex').slice(0, 16);
}
