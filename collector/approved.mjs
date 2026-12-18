// Which pages are approved (in the baseline) and which of the owner's decisions still have to be applied (0.8).
// Usage: node approved.mjs <approvals.json|jsonl>   prints what is left to do, from ALL report dates.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const BASELINE_CONFIG = path.join(here, '..', 'eval', 'baseline', 'config.json');

export function baselineItems(file = BASELINE_CONFIG) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).items;
}

/**
 * Pure: the newest decision per item over every report date, minus those already applied.
 * docs = [{item, decision, savedAt}] (or {data: {...}}); items = baseline config items [{id, approved}].
 * Returns {add: ids to add to the baseline, reapprove: ids whose new look was accepted, bugs: ids marked as a bug}.
 */
export function pendingApprovals(docs, items) {
  const last = new Map();
  for (const raw of docs) {
    const d = raw.data || raw;
    if (!d.item || !d.savedAt) continue;
    const old = last.get(d.item);
    if (!old || old.savedAt < d.savedAt) last.set(d.item, d);
  }
  const have = new Map(items.map((i) => [i.id, i]));
  const out = { add: [], reapprove: [], bugs: [] };
  for (const [id, d] of last) {
    const it = have.get(id);
    if (d.decision === 'bug') out.bugs.push(id);
    else if ((d.decision === 'approve' || d.decision === 'approve-new') && !it) out.add.push(id);
    else if (d.decision === 'approve-new' && (it.approved || '') < d.savedAt.slice(0, 10)) out.reapprove.push(id);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = fs.readFileSync(process.argv[2], 'utf8').trim();
  let docs;
  try { const j = JSON.parse(text); docs = Array.isArray(j) ? j : j.documents || [j]; } catch { docs = text.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)); }
  const p = pendingApprovals(docs, baselineItems());
  console.log(`add: ${p.add.join(', ') || '-'}\nre-approve: ${p.reapprove.join(', ') || '-'}\nbugs: ${p.bugs.join(', ') || '-'}`);
}
