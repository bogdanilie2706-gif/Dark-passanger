// The quality sweep in one command (tasks 0.19, 4.49).
// Usage: node sweep.mjs <url>... | --file list.txt  [--again]
// Per site: skip rule (eval/sweep-sites.json), robots.txt, one light visit (bot check + light shot), then
// text-contrast.js --full. Prints one line per site, builds contact sheets (light | ours) and records the
// finished sites in the JSON. Full output: out/sweep/<date>/<site>/. A bot check is never retried or bypassed.
// --again: sweep 'ok' and 'defect' hosts again (never 'bot-check' or 'report').
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';
import { freemem } from 'os';
import { challengeReason } from './challenge.js';
import { hostDir } from './render.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SITES_FILE = path.join(__dirname, '..', 'eval', 'sweep-sites.json');
const USER_AGENT = 'Mozilla/5.0 (compatible; sweep-check)';
const AT_ONCE = 3; // 2 when memory is short; one less after each time limit or failed start
const SITE_LIMIT_MS = (+process.env.SWEEP_LIMIT_S || 120) * 1000; // raise it when the computer is busy
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Pure: the key of a site in the JSON: its host without "www.". */
export const hostKey = (url) => new URL(url).hostname.toLowerCase().replace(/^www\./, '');

/** Pure: why this JSON entry is skipped, or null. --again never overrides 'bot-check' or 'report'. */
export function skipReason(entry, again = false) {
  if (!entry) return null;
  if (again && (entry.status === 'ok' || entry.status === 'defect')) return null;
  const why = { ok: 'already swept', defect: 'already swept (had a defect)', 'bot-check': 'bot check', report: 'in the report set' };
  return `${why[entry.status] || entry.status}${entry.date ? `, ${entry.date}` : ''}`;
}

/** Pure: the Allow / Disallow rules of the "User-agent: *" groups of a robots.txt. */
export function parseRobots(text) {
  const rules = [];
  let star = false;
  let inAgents = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(raw.replace(/#.*/, '').trim());
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      star = (inAgents && star) || value === '*'; // consecutive user-agent lines share one group
      inAgents = true;
      continue;
    }
    if (key !== 'allow' && key !== 'disallow') continue;
    inAgents = false;
    if (star && value) rules.push({ allow: key === 'allow', path: value });
  }
  return rules;
}

/** Pure: may this path(+query) be loaded? The longest matching rule wins, Allow on a tie. */
export function robotsAllowed(rules, target) {
  let best = null;
  for (const r of rules) {
    const end = r.path.endsWith('$');
    const body = (end ? r.path.slice(0, -1) : r.path).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    if (!new RegExp(`^${body}${end ? '$' : ''}`).test(target)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return !best || best.allow;
}

/** Pure: what a robots.txt answer means (status 0 = no answer): the rules, or why the site is skipped. */
export function robotsAnswer(status, text = '') {
  if (status >= 200 && status < 300) return { rules: parseRobots(text) };
  if (status >= 400 && status < 500) return { rules: [] };
  return { skip: status ? `robots.txt answers ${status}` : 'robots.txt did not answer' };
}

const BOT_WORDS = /verify (that )?you('| a)re (a )?human|are you a robot|captcha|access denied|just a moment|press (and|&) hold|security (verification|check)|you have been blocked|session is temporarily paused|slide right to/i;

/** Pure: why this visit is a bot check, or null. */
export function botCheck({ status = 200, title = '', text = '', html = '', frames = [] }) {
  if (status === 403 || status === 429) return `HTTP ${status}`;
  if (text.length < 1500 && BOT_WORDS.test(`${title}\n${text}`)) return 'bot-check page';
  return challengeReason({ status, title, html, frames, textLength: text.length });
}

/** Pure: text-contrast.js output -> { applied, runs, below, worst } or null. */
export function parseContrast(output) {
  const head = /applied=(\S+)\s+runs=(\d+)\s+below [\d.]+: (\d+)/.exec(output);
  if (!head) return null;
  let worst = null;
  for (const m of output.matchAll(/^ {2}(\d+\.\d+) {2}(#[0-9a-f]+) on (#[0-9a-f]+) .*? y=-?\d+ {2}"(.*)"/gm)) {
    const k = Number(m[1]);
    if (!worst || k < worst.k) worst = { k, fg: m[2], bg: m[3], text: m[4] };
  }
  return { applied: head[1], runs: Number(head[2]), below: Number(head[3]), worst };
}

/** Pure: the report line of a swept site. */
export function siteLine(host, r) {
  const note = r.applied === 'null' ? ' [not themed]' : '';
  if (!r.below) return `${host}: ok (${r.runs} texts)${note}`;
  const w = r.worst;
  return `${host}: ${r.below} low-contrast of ${r.runs}${w ? `, worst ${w.k.toFixed(2)} ${w.fg} on ${w.bg} "${w.text.replace(/\s+/g, ' ').slice(0, 30)}"` : ''}${note}`;
}

/** Pure: did Firefox itself fail to start? */
export const launchFailed = (output) => /LAUNCH-FAILED|Failed to launch|WS endpoint|Browser was not found|while trying to connect to the browser/i.test(output);

export function parseArgs(argv, read = (f) => readFileSync(f, 'utf8')) {
  const urls = [];
  let again = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--again') again = true;
    else if (a === '--file') urls.push(...read(argv[++i]).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else urls.push(a);
  }
  if (!urls.length) throw new Error('Usage: node sweep.mjs <url>... | --file list.txt [--again]');
  return { urls: urls.map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`)), again };
}

/** Child mode: one light visit without the extension; prints what it saw and saves the light shot. */
async function probe(url, shot) {
  const { default: puppeteer } = await import('puppeteer-core');
  let browser;
  try {
    browser = await puppeteer.launch({ timeout: 120000,
      browser: 'firefox',
      executablePath: findFirefox(),
      headless: true,
      extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light },
    });
  } catch (e) {
    console.log(`LAUNCH-FAILED ${e.message}`);
    return;
  }
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    let response = null;
    let error = null;
    response = await page.goto(url, { waitUntil: 'load', timeout: 45000 }).catch((e) => { error = e.message; return null; });
    await sleep(4000);
    const info = await page.evaluate(() => ({
      title: document.title || '',
      text: document.body ? (document.body.innerText || '').trim().slice(0, 3000) : '',
      html: document.documentElement.outerHTML.slice(0, 300000),
      frames: [...document.querySelectorAll('iframe')].map((f) => f.src || ''),
    }));
    await page.screenshot({ path: shot });
    const status = response ? response.status() : 0;
    console.log(`PROBE ${JSON.stringify({ status, finalUrl: page.url(), error, bot: botCheck({ status: status || 200, ...info }), textLength: info.text.length })}`);
  } finally {
    await browser.close();
  }
}

/** Runs node with args; kills that process tree (only ours) after ms. */
function runNode(args, ms) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: __dirname, detached: process.platform !== 'win32' });
    let output = '';
    let timedOut = false;
    const add = (d) => { output += d; };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']);
      else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }, Math.max(1, ms));
    child.on('close', () => { clearTimeout(timer); resolve({ output, timedOut }); });
  });
}

const robotsByOrigin = new Map();
async function robotsSkip(url) {
  const u = new URL(url);
  if (!robotsByOrigin.has(u.origin)) {
    let status = 0;
    let text = '';
    try {
      const res = await fetch(`${u.origin}/robots.txt`, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(15000) });
      status = res.status;
      if (res.ok) text = await res.text();
    } catch { status = 0; }
    robotsByOrigin.set(u.origin, robotsAnswer(status, text));
    await sleep(1100);
  }
  const answer = robotsByOrigin.get(u.origin);
  if (answer.skip) return answer.skip;
  return robotsAllowed(answer.rules, u.pathname + u.search) ? null : 'robots.txt disallows';
}

/** One site: { line, record?, light?, ours? } or { retry: true }. */
async function sweepSite(url, { sites, again, outRoot }) {
  const host = hostKey(url);
  const skip = (why, record) => ({ line: `${host}: skipped: ${why}`, record });
  const why = await robotsSkip(url);
  if (why) return skip(why);
  const dir = path.join(outRoot, hostDir(url));
  await mkdir(dir, { recursive: true });
  const light = path.join(dir, 'light.png');
  const started = Date.now();
  const first = await runNode([__filename, '--probe', url, light], SITE_LIMIT_MS);
  if (launchFailed(first.output)) return { retry: true, line: `${host}: skipped: Firefox did not start` };
  if (first.timedOut) return { retry: true, line: `${host}: skipped: time limit` };
  const found = /^PROBE (.*)$/m.exec(first.output);
  if (!found) return skip(`light visit failed (${first.output.trim().split('\n')[0].slice(0, 80)})`);
  const seen = JSON.parse(found[1]);
  if (seen.bot) return skip(`bot check (${seen.bot.slice(0, 60)})`, 'bot-check');
  if (seen.status >= 400) return skip(`HTTP ${seen.status}`);
  if (seen.error && seen.textLength < 200) return skip(`does not load (${seen.error.slice(0, 60)})`);
  const final = seen.finalUrl && /^https?:/.test(seen.finalUrl) ? seen.finalUrl : url;
  if (hostKey(final) !== host) {
    const known = skipReason(sites[hostKey(final)], again);
    if (known) return skip(`redirects to ${hostKey(final)}: ${known}`);
    const not = await robotsSkip(final);
    if (not) return skip(`redirects to ${hostKey(final)}: ${not}`);
  }
  await sleep(1100);
  const run = await runNode([path.join(__dirname, 'text-contrast.js'), url, '--full', '--out', outRoot], SITE_LIMIT_MS - (Date.now() - started));
  writeFileSync(path.join(dir, 'text-contrast.txt'), run.output);
  if (launchFailed(run.output)) return { retry: true, line: `${host}: skipped: Firefox did not start` };
  const res = parseContrast(run.output);
  if (!res && run.timedOut) return { retry: true, line: `${host}: skipped: time limit` };
  if (!res) return skip(`text-contrast failed (${run.output.trim().split('\n')[0].slice(0, 80)})`);
  // Plenty of text on the light visit, next to none with the extension: a check on the later visit.
  if (res.runs < 15 && seen.textLength >= 1500) return skip(`only ${res.runs} texts on the themed visit, taken as a bot check`, 'bot-check');
  return { line: siteLine(host, res), record: res.below ? 'defect' : 'ok', light, ours: path.join(dir, 'contrast-themed.png'), final: hostKey(final) };
}

// 5x7 letters for the names on the sheets (one byte per column, lowest bit on top).
const FONT = Object.fromEntries(Object.entries({
  0: '3e5149453e', 1: '00427f4000', 2: '4261514946', 3: '2141454b31', 4: '1814127f10', 5: '2745454539', 6: '3c4a494930', 7: '0171090503', 8: '3649494936', 9: '064949291e',
  a: '2054545478', b: '7f48444438', c: '3844444420', d: '384444487f', e: '3854545418', f: '087e090102', g: '0c5252523e', h: '7f08040478', i: '00447d4000', j: '2040443d00',
  k: '7f10284400', l: '00417f4000', m: '7c04180478', n: '7c08040478', o: '3844444438', p: '7c14141408', q: '081414187c', r: '7c08040408', s: '4854545420', t: '043f444020',
  u: '3c4040207c', v: '1c2040201c', w: '3c4030403c', x: '4428102844', y: '0c5050503c', z: '4464544c44', '.': '0060600000', '-': '0808080808', _: '4040404040', '|': '00007f0000',
}).map(([k, v]) => [k, v.match(/../g).map((h) => parseInt(h, 16))]));

/** Pure: a contact sheet, two sites per row, each as light | ours under its name. items: { name, light, ours } (PNGs or null). */
export function buildSheet(items, { w = 480, h = 300 } = {}) {
  const label = 22, gap = 4, between = 16, perRow = 2;
  const block = 2 * w + gap;
  const cols = Math.min(perRow, items.length);
  const sheet = new PNG({ width: cols * block + (cols - 1) * between, height: Math.ceil(items.length / perRow) * (label + h + gap) });
  const set = (x, y, r, g, b) => { const o = (y * sheet.width + x) * 4; sheet.data[o] = r; sheet.data[o + 1] = g; sheet.data[o + 2] = b; sheet.data[o + 3] = 255; };
  for (let y = 0; y < sheet.height; y++) for (let x = 0; x < sheet.width; x++) set(x, y, 255, 0, 255);
  items.forEach((item, n) => {
    const ox = (n % perRow) * (block + between), oy = Math.floor(n / perRow) * (label + h + gap);
    for (let y = 0; y < label; y++) for (let x = 0; x < block; x++) set(ox + x, oy + y, 255, 255, 255);
    [...`${item.name}  light | ours`.toLowerCase()].forEach((ch, i) => {
      (FONT[ch] || []).forEach((bits, cx) => {
        for (let cy = 0; cy < 7; cy++) {
          if (!(bits >> cy & 1)) continue;
          for (let k = 0; k < 4; k++) { const x = 4 + i * 12 + cx * 2 + (k & 1); if (x < block) set(ox + x, oy + 4 + cy * 2 + (k >> 1), 0, 0, 0); }
        }
      });
    });
    [item.light, item.ours].forEach((p, side) => {
      if (!p) return;
      // Box average as in sheet.js, so small text stays visible.
      const k = p.width / w;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let r = 0, g = 0, b = 0, c = 0;
          for (let sy = Math.floor(y * k); sy < Math.max(Math.floor((y + 1) * k), Math.floor(y * k) + 1) && sy < p.height; sy++) {
            for (let sx = Math.floor(x * k); sx < Math.max(Math.floor((x + 1) * k), Math.floor(x * k) + 1); sx++) { const i = (sy * p.width + sx) * 4; r += p.data[i]; g += p.data[i + 1]; b += p.data[i + 2]; c++; }
          }
          if (c) set(ox + side * (w + gap) + x, oy + label + y, r / c, g / c, b / c);
        }
      }
    });
  });
  return sheet;
}

async function main() {
  const { urls, again } = parseArgs(process.argv.slice(2));
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((v) => String(v).padStart(2, '0')).join('-');
  const outRoot = path.join(__dirname, 'out', 'sweep', date);
  await mkdir(outRoot, { recursive: true });
  const sites = existsSync(SITES_FILE) ? JSON.parse(readFileSync(SITES_FILE, 'utf8')) : {};
  const save = (host, status) => {
    sites[host] = { status, date };
    writeFileSync(SITES_FILE, `{\n${Object.keys(sites).sort().map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(sites[k])}`).join(',\n')}\n}\n`);
  };

  const queue = [];
  const taken = new Set();
  for (const url of urls) {
    const host = hostKey(url);
    const why = taken.has(host) ? 'host already in this list' : skipReason(sites[host], again);
    if (why) { console.log(`${host}: skipped: ${why}`); } else queue.push({ url, tries: 0 });
    taken.add(host);
  }

  const shots = [];
  const running = new Set();
  let atOnce = freemem() < 1.5e9 ? AT_ONCE - 1 : AT_ONCE;
  while (queue.length || running.size) {
    while (queue.length && running.size < atOnce) {
      const job = queue.shift();
      const task = sweepSite(job.url, { sites, again, outRoot })
        .catch((e) => ({ line: `${hostKey(job.url)}: skipped: ${e.message.slice(0, 80)}` }))
        .then((r) => {
          running.delete(task);
          if (r.retry) {
            atOnce = Math.max(1, atOnce - 1);
            if (!job.tries++) { queue.push(job); return; }
          }
          console.log(r.line);
          if (r.record) {
            save(hostKey(job.url), r.record);
            if (r.final && r.final !== hostKey(job.url)) save(r.final, r.record);
          }
          if (r.light) shots.push({ name: hostKey(job.url), light: r.light, ours: r.ours });
        });
      running.add(task);
    }
    await Promise.race(running);
  }

  const read = (f) => (existsSync(f) ? PNG.sync.read(readFileSync(f)) : null);
  shots.sort((a, b) => a.name.localeCompare(b.name));
  let number = 1;
  for (let i = 0; i < shots.length; i += 6) {
    while (existsSync(path.join(outRoot, `sheet-${number}.png`))) number++;
    const file = path.join(outRoot, `sheet-${number}.png`);
    writeFileSync(file, PNG.sync.write(buildSheet(shots.slice(i, i + 6).map((s) => ({ name: s.name, light: read(s.light), ours: read(s.ours) })))));
    console.log(`sheet: ${file}`);
  }
  console.log(`${urls.length} sites: ${shots.length} swept, ${urls.length - shots.length} skipped. Full output: ${outRoot}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const run = process.argv[2] === '--probe' ? probe(process.argv[3], process.argv[4]) : main();
  run.catch((err) => {
    console.error(`sweep failed: ${err.message}`);
    process.exitCode = 1;
  });
}
