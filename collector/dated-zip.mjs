// Test zip whose version shows which build it is: release/dark_passenger-0.2.0.261223.zip (0.23).
// Usage: node dated-zip.mjs [--day YYYY-MM-DD]. The code itself keeps its version; only the copy in the zip gets the day.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEEP = 5;

/** '0.2.0' + '2026-12-23' -> '0.2.0.261223' (year first: it always grows, also in January). */
export function datedVersion(version, day) {
  const m = /^\d\d(\d\d)-(\d\d)-(\d\d)/.exec(day);
  if (!m) throw new Error(`bad day ${day}`);
  return `${version.split('.').slice(0, 3).join('.')}.${Number(m[1] + m[2] + m[3])}`;
}

/** Zips made this way (6-digit day) beyond the newest `keep`. Release zips and hand-made ones are never listed. */
export function oldDatedZips(names, keep = KEEP) {
  const day = (n) => Number((n.match(/^dark_passenger-\d+\.\d+\.\d+\.(\d{6})\.zip$/) || [])[1] || 0);
  return names.filter(day).sort((a, b) => day(b) - day(a)).slice(keep);
}

export function buildDatedZip(day) {
  const src = path.join(repo, 'extension'), release = path.join(repo, 'release');
  const webExt = path.join(src, 'node_modules', 'web-ext', 'bin', 'web-ext.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-zip-'));
  try {
    const copy = path.join(tmp, 'extension');
    fs.cpSync(src, copy, { recursive: true, filter: (f) => path.basename(f) !== 'node_modules' });
    const file = path.join(copy, 'manifest.json');
    const text = fs.readFileSync(file, 'utf8');
    const version = datedVersion(JSON.parse(text).version, day);
    fs.writeFileSync(file, text.replace(/("version"\s*:\s*")[^"]+/, `$1${version}`));
    const web = (args) => spawnSync(process.execPath, [webExt, ...args], { cwd: copy, encoding: 'utf8', timeout: 4 * 60000, windowsHide: true });
    const lint = web(['lint', '--source-dir', '.', '--output', 'json']);
    let s = null;
    try { s = JSON.parse(lint.stdout).summary; } catch { /* reported below */ }
    if (!s || s.errors) throw new Error(`lint: ${s ? `${s.errors} errors` : (lint.stderr || lint.stdout).slice(0, 200)}`);
    web(['build', '--source-dir', '.', '--artifacts-dir', release, '--overwrite-dest']);
    const zip = path.join(release, `dark_passenger-${version}.zip`);
    if (!fs.existsSync(zip)) throw new Error('zip not written');
    for (const old of oldDatedZips(fs.readdirSync(release))) fs.rmSync(path.join(release, old));
    return { zip, version, warnings: s.warnings };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--day');
  const now = new Date();
  const day = i > 0 ? process.argv[i + 1] : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  try { const r = buildDatedZip(day); console.log(`${r.zip} (lint: 0 errors, ${r.warnings} warnings)`); } catch (e) { console.error(`dated zip failed: ${e.message}`); process.exitCode = 1; }
}
