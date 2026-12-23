/* Qoot: merging one person's data from several devices. Plain functions, no page and no network.

   Data travels as documents (settings, foods, meals, each half month of days). A document is taken apart
   into units: one meal, one glass of water, one day's weight, one setting. For each document a device
   remembers the units it last had in common with the account, as short fingerprints (the "base"). That is
   enough to tell what changed here, what changed there and what was deleted, and so to keep both.

   When the same unit changed in both places, the account's version stays and this device's version goes to
   `conflicts`, a document of its own that reaches every device, for the person to choose. */
(function (root) {
  'use strict';
  const plain = x => !!x && typeof x === 'object' && !Array.isArray(x);
  // The same text for the same content: key order and empty values don't count.
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(x => (x == null ? 'null' : stable(x))).join() + ']';
    if (plain(v)) return '{' + Object.keys(v).filter(k => v[k] != null).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join() + '}';
    return JSON.stringify(v);
  }
  function hash(s) { // cyrb53: 53 bits, for telling versions apart (not for security)
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }
  const print = v => hash(stable(v));

  const LISTS = ['log', 'water', 'workouts'], GROUPS = ['settings', 'goals', 'profile', 'weeks'];
  // Unit names: "i/<id>" a food, meal or conflict; "n/<id>" how often and when it was last used;
  // "<day>/log/<id>", "<day>/weight"; "goals/p", "x/onboarded".
  function split(id, data) {
    const u = {}, put = (k, v) => { if (v != null) u[k] = v; };
    const each = (list, at) => (Array.isArray(list) ? list : []).forEach(x => {
      if (!plain(x)) return;
      let k = at + (x.id != null ? x.id : '~' + print(x)); while (k in u) k += '~'; // no id, or one used twice: kept apart
      u[k] = x;
    });
    if (id === 'meta') {
      for (const k of Object.keys(data || {})) { if (GROUPS.includes(k) && plain(data[k])) for (const f of Object.keys(data[k])) put(k + '/' + f, data[k][f]); else put('x/' + k, data[k]); }
    } else if (id[0] === 'd') {
      const days = (data && data.days) || {};
      for (const k of Object.keys(days)) for (const f of Object.keys(days[k] || {})) { if (LISTS.includes(f)) each(days[k][f], k + '/' + f + '/'); else put(k + '/' + f, days[k][f]); }
    } else {
      each(data && data.items, 'i/');
      for (const k of Object.keys(u)) {
        const { used, last, ...core } = u[k]; u[k] = core;
        if (used || last) u['n/' + k.slice(2)] = { used: used || 0, last: last || 0 };
      }
    }
    return u;
  }
  const index = units => { const o = {}; for (const k of Object.keys(units)) o[k] = print(units[k]); return o; };
  function sameIndex(a, b) { const x = Object.keys(a); return x.length === Object.keys(b).length && x.every(k => a[k] === b[k]); }

  // `base`: the index last held in common, or null when unknown (then nothing counts as deleted).
  // Returns the merged units, and what the person should look at: { path, mine, kept }.
  function merge(id, base, mine, theirs) {
    const units = {}, conflicts = [], b = base || {}, keep = (k, v) => { if (v !== undefined) units[k] = v; };
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const m = mine[k], t = theirs[k], pm = m === undefined ? '' : print(m), pt = t === undefined ? '' : print(t), was = b[k];
      if (pm === pt) keep(k, m);
      else if (was !== undefined && pm === was) keep(k, t); // changed or deleted there
      else if (was !== undefined && pt === was) keep(k, m); // changed or deleted here
      else if (was === undefined && (m === undefined || t === undefined)) keep(k, m === undefined ? t : m); // new in one place
      else if (k.startsWith('n/')) keep(k, { used: Math.max((m || t).used, (t || m).used), last: Math.max((m || t).last, (t || m).last) });
      else if (m !== undefined && t !== undefined && /\/eod$/.test(k)) keep(k, Math.max(m, t));
      else if (k === 'x/onboarded' || k === 'settings/trackAsked') keep(k, !!m || !!t);
      else if (m === undefined || t === undefined) { keep(k, m === undefined ? t : m); conflicts.push({ path: k, mine: null, kept: m === undefined ? t : m }); } // edited in one place, deleted in the other: the edit stays
      else { keep(k, t); if (base || id !== 'meta' || /^(goals|profile|weeks)\//.test(k)) conflicts.push({ path: k, mine: m, kept: t }); }
    }
    for (const k of Object.keys(units)) if (k.startsWith('n/') && !(('i/' + k.slice(2)) in units)) delete units[k];
    return { units, conflicts };
  }
  // A write can arrive while its answer is lost. `sent` is { w, ix }: its name, and an index of what was in it.
  // If the account lists that name, all of it was held in common. If the account doesn't say, units found there
  // exactly as sent were. What either side did since is then a change like any other.
  // Tabs can race to replace the same revision. Keep each attempt until we know which one won.
  function attempts(sent) {
    return sent ? [{ w: sent.w, ix: sent.ix }, ...(sent.previous || [])] : [];
  }
  function remember(sent, other) {
    const all = new Map(attempts(sent).concat(attempts(other)).map(a => [a.w, a]));
    const [latest, ...previous] = [...all.values()].slice(0, 50); // match the server's write history
    return previous.length ? { ...latest, previous } : latest;
  }
  function landed(base, sent, there, writes) {
    if (!sent) return base;
    const all = attempts(sent);
    for (const w of (writes || []).slice().reverse()) {
      const found = all.find(a => a.w === w);
      if (found) return found.ix;
    }
    const b = Object.assign({}, base);
    for (const { ix } of all) for (const k of Object.keys(ix)) if (there[k] === ix[k]) b[k] = ix[k];
    return b;
  }
  root.QOOT_SYNC = { attempts, remember, landed, split, index, sameIndex, merge, print, stable, LISTS, GROUPS };
})(typeof window !== 'undefined' ? window : globalThis);
