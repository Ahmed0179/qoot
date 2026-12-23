// The merge rules in js/sync.js, on made-up histories: node tests/merge.mjs   (SEED=n repeats a run)
// Three devices add, edit and delete at random, go on- and offline, lose answers and meet a server that only
// accepts a write on top of its current version. Then every record is checked against what really happened.
import '../js/sync.js';
const { split, index, sameIndex, merge, landed, stable, print } = globalThis.QOOT_SYNC;
let failed = 0, passed = 0; const ok = (n, c, d = '') => { if (c) passed++; else { failed++; console.log('FAIL', n, d); } };
const clone = x => JSON.parse(JSON.stringify(x));
{
  const { remember, attempts } = globalThis.QOOT_SYNC;
  let sent;
  for (let n = 0; n < 80; n++) sent = remember({ w: String(n), ix: { n } }, sent);
  ok('retry history is bounded and includes the latest attempt', attempts(sent).length === 50 && sent.w === '79');
  ok('the server picks the winning attempt across tabs', landed({}, sent, {}, ['55', '62']).n === 62);
}

// ---- rules, one by one
const U = (o, id = 'd2026-01a') => split(id, { days: { '2026-01-02': { log: Object.entries(o).filter(([k]) => k !== 'w').map(([k, v]) => ({ id: k, v })), weight: o.w } } });
const names = u => Object.keys(u).filter(k => k.includes('/log/')).map(k => k.split('/')[2] + '=' + u[k].v).sort().join();
const run = (b, m, t) => { const r = merge('d2026-01a', b && index(U(b)), U(m), U(t)); return [names(r.units), r.conflicts.length]; };
for (const [what, b, m, t, want, n] of [
  ['added in both', {}, { a: 1 }, { b: 1 }, 'a=1,b=1', 0], ['deleted there', { a: 1, b: 1 }, { a: 1, b: 1 }, { b: 1 }, 'b=1', 0], ['deleted here', { a: 1 }, {}, { a: 1 }, '', 0],
  ['edited here', { a: 1 }, { a: 2 }, { a: 1 }, 'a=2', 0], ['edited there', { a: 1 }, { a: 1 }, { a: 3 }, 'a=3', 0], ['the same edit twice', { a: 1 }, { a: 2 }, { a: 2 }, 'a=2', 0],
  ['two edits', { a: 1 }, { a: 2 }, { a: 3 }, 'a=3', 1], ['edited here, deleted there', { a: 1 }, { a: 2 }, {}, 'a=2', 1], ['deleted here, edited there', { a: 1 }, {}, { a: 2 }, 'a=2', 1],
  ['no common version: nothing is a deletion', null, { a: 1 }, { b: 1 }, 'a=1,b=1', 0]]) { const r = run(b, m, t); ok(what, r[0] === want && r[1] === n, r); }
ok('key order and empty values are no change', stable({ a: 1, b: { c: null, d: [1] } }) === stable({ b: { d: [1] }, a: 1, e: undefined }));
ok('two records with one id, or none, are both kept', Object.keys(split('foods', { items: [{ id: 'x', n: 1 }, { id: 'x', n: 2 }, { n: 3 }] })).length === 3);
{ const M = (u, l, name = 'm') => split('meals', { items: [{ id: 'm', name, used: u, last: l }] }), r = merge('meals', index(M(1, 1)), M(3, 9), M(2, 5)); ok('counting a meal\'s use on two devices is no conflict', r.conflicts.length === 0 && r.units['n/m'].used === 3 && r.units['n/m'].last === 9);
  const q = merge('meals', index(M(1, 1)), M(3, 9), M(1, 1, 'renamed')); ok('nor with a rename elsewhere', q.conflicts.length === 0 && q.units['i/m'].name === 'renamed' && q.units['n/m'].used === 3); }
{ const g = (p, f) => split('meta', { goals: { p, f }, onboarded: true }), r = merge('meta', index(g(1, 1)), g(2, 1), g(1, 5)); ok('two different goals changed', r.units['goals/p'] === 2 && r.units['goals/f'] === 5 && !r.conflicts.length); }

// ---- random histories
let seed = +process.env.SEED || 1; const first = seed; const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647), pick = a => a[Math.floor(rnd() * a.length)];
const DOC = 'd2026-01a', OPS = 120, RUNS = +process.env.RUNS || 1500; let conflictsSeen = 0, lostAnswers = 0;
for (let run = 0; run < RUNS && !failed; run++) {
  const start = seed; let rev = 0, doc = null, n = 0; const everMade = new Map(), deletedBy = new Map(); // id -> versions; id -> what the deleter saw
  const dev = Array.from({ length: 3 }, () => ({ units: {}, base: null, r: null, sent: null, set: [] }));
  const push = (d, lose) => { // the app's flush: send, merge on 409, send again
    for (let i = 0; i < 6; i++) {
      const known = d.base || {}; if (sameIndex(index(d.units), known) && d.r === (doc && doc.r)) return;
      if (d.r !== (doc && doc.r)) { const r = merge(DOC, landed(d.base, d.sent, index(doc.units), doc.w), d.units, doc.units); d.sent = null; d.units = clone(r.units); r.conflicts.forEach(c => d.set.push(clone(c))); d.base = index(doc.units); d.r = doc.r; continue; }
      if (sameIndex(index(d.units), known)) return;
      const ix = index(d.units), w = 'w' + rnd(); doc = { r: ++rev, units: clone(d.units), w: [...(doc ? doc.w : []), w].slice(-50) }; if (lose) { d.sent = { w, ix }; lostAnswers++; return; } d.base = ix; d.r = doc.r;
    }
  };
  for (let i = 0; i < OPS; i++) {
    const d = pick(dev), here = Object.keys(d.units), k = here.length ? pick(here) : null, x = rnd();
    if (x < 0.4 || !k) { const id = '2026-01-02/log/' + ++n; d.units[id] = { id: n, v: 0 }; everMade.set(id, new Set([print(d.units[id])])); }
    else if (x < 0.55) { d.units[k] = { id: d.units[k].id, v: Math.floor(rnd() * 1e9) }; everMade.get(k).add(print(d.units[k])); }
    else if (x < 0.65) { if (!deletedBy.has(k)) deletedBy.set(k, new Set()); deletedBy.get(k).add(print(d.units[k])); delete d.units[k]; }
    else push(d, rnd() < 0.15);
  }
  for (let i = 0; i < 3; i++) dev.forEach(d => push(d));
  const [a, b, c] = dev.map(d => stable(d.units)), aside = new Set(dev.flatMap(d => d.set).filter(x => x.mine).map(x => x.path + print(x.mine))), say = `SEED=${start}`; conflictsSeen += aside.size;
  if (a !== b || b !== c || a !== stable(doc.units)) ok('all devices end the same', false, say);
  for (const [id, versions] of everMade) {
    const now = dev[0].units[id], gone = deletedBy.get(id);
    if (!now && !gone) ok('a record nobody deleted is there', false, `${say} ${id}`);
    if (now && !versions.has(print(now))) ok('a record holds something someone wrote', false, `${say} ${id}`);
    if (now && gone && versions.size === 1) ok('a deleted, never edited record stays deleted', false, `${say} ${id}`);
  }
}
ok(`${RUNS} random histories of ${OPS} steps: same result on every device, nothing lost, nothing back (${conflictsSeen} versions set aside, ${lostAnswers} lost answers)`, !failed); if (!failed) console.log(`random: ${RUNS} histories, ${conflictsSeen} versions set aside, ${lostAnswers} lost answers, SEED=${first}`);
console.log(`${passed}/${passed + failed} merge checks passed`); process.exit(failed ? 1 : 0);
