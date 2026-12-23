/*! Qoot (قوت) — open-source tracker for calories, macros, water, workouts and weight. MIT License. */
(() => {
  'use strict';

  /* ================= Config ================= */
  const VERSION = '3.0.0-dev';
  // Set to your repository URL (e.g. 'https://github.com/you/qoot') to show a link in Settings.
  const REPO_URL = 'https://github.com/Ahmed0179/qoot';
  const STORE_KEY = 'qoot:v1', SYNC = window.QOOT_SYNC;
  const TYPES = ['breakfast', 'lunch', 'dinner', 'snack'];
  const MACROS = ['p', 'f', 'c']; // protein, fat, carbs
  const MNAME = { k: 'calories', p: 'protein', f: 'fat', c: 'carbs' };
  const UNITS = ['g', 'ml', 'piece', 'slice', 'scoop', 'tbsp', 'tsp', 'cup', 'serving'];
  const WTYPES = ['walk', 'bike', 'swim', 'gym', 'other']; // workout types you log by hand (e.g. from a Garmin watch)
  const WICON = { walk: 'shoe', bike: 'bike', swim: 'swim', gym: 'dumbbell', other: 'bolt' };
  // Weights sessions: the day of an Upper/Lower + Push/Pull/Legs split, the muscle each exercise works
  // (and which part of it), and the equipment. The first part of each muscle is the one picked by default.
  const SPLIT = ['upper', 'lower', 'push', 'pull', 'legs', 'full', 'ant', 'post'];
  // Programs the split days belong to: Upper/Lower, Push/Pull/Legs, Anterior/Posterior, Full Body.
  const SPLIT_GROUPS = [['upper', 'lower'], ['push', 'pull', 'legs'], ['ant', 'post'], ['full']];
  const MUSCLES = {
    chest: ['mid', 'upper', 'lower'], shoulders: ['front', 'side', 'rear'], back: ['lats', 'mid', 'traps', 'lower'],
    arms: ['biceps', 'triceps', 'forearms'], legs: ['quads', 'hams', 'glutes', 'calves'], core: ['abs'],
  };
  const EQUIP = ['machine', 'db', 'bb', 'cable', 'smith', 'bw'];
  const ACTIVITY = [1.2, 1.375, 1.55, 1.725, 1.9];
  const WATER_SIZES = [[150, 'cup'], [250, 'glass'], [330, 'can'], [500, 'bottle']];
  const AI_MODEL = 'claude-haiku-5-5'; // default model for the Claude option; editable in Settings
  const OFF_FIELDS = 'code,product_name,product_name_ar,product_name_en,generic_name,brands,nutriments,serving_quantity,serving_size';
  // Loaded only when the browser has no built-in barcode reader (e.g. iPhone Safari).
  const BARCODE_POLYFILL = 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.5/+esm';
  const I18N = window.QOOT_I18N;
  const WM = window.QOOT_WORDMARK;
  const PREVIEW = !!window.QOOT_PREVIEW; // hosted preview: no printing, downloads, camera or outside requests
  const SINGLE = !!window.QOOT_SINGLE; // single-file build: no service worker

  /* ================= Helpers ================= */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  let uidN = 0;
  const uid = () => Date.now().toString(36) + (uidN++).toString(36) + Math.random().toString(36).slice(2, 6);
  const round = (v, d = 0) => { const m = 10 ** d; return Math.round((+v + Number.EPSILON) * m) / m; };
  const clone = o => JSON.parse(JSON.stringify(o));
  const Z = () => ({ k: 0, p: 0, f: 0, c: 0 });
  const add4 = (a, b) => ({ k: a.k + b.k, p: a.p + b.p, f: a.f + b.f, c: a.c + b.c });
  const sum4 = list => list.reduce(add4, Z());
  const mul = (n, m) => ({ k: n.k * m, p: n.p * m, f: n.f * m, c: n.c * m });
  const r4 = n => ({ k: round(n.k, 1), p: round(n.p, 1), f: round(n.f, 1), c: round(n.c, 1) });
  const kcalOf = n => n.p * 4 + n.c * 4 + n.f * 9;
  const asciiDigits = s => String(s).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0)).replace(/٫/g, '.');

  // Parses typed numbers, including Arabic-Indic digits and the Arabic decimal separator.
  function num(v) {
    if (typeof v === 'number') return v;
    if (v == null) return NaN;
    const s = asciiDigits(String(v).trim()).replace(/,/g, '.').replace(/[٬\s]/g, '').replace(/[^0-9.\-]/g, '');
    if (!s || s === '.' || s === '-') return NaN;
    return parseFloat(s);
  }
  const NF = [0, 1, 2].map(d => new Intl.NumberFormat('en-US', { maximumFractionDigits: d }));
  const fmt = (v, d = 0) => { if (v == null || !isFinite(v)) return '–'; const r = round(v, d); return NF[d].format(r === 0 ? 0 : r); };
  const fmtG = v => fmt(v, Math.abs(v) < 10 ? 1 : 0);
  const fmtIn = v => (v == null || v === '' || !isFinite(v)) ? '' : String(round(v, 2));
  const fmtL = ml => fmt(ml / 1000, 1);
  const NF1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmtL1 = ml => NF1.format(round(ml / 1000, 1)); // "1.0 / 3.0 L" so it never reads as a fraction
  const fmtK = v => (v >= 10000 ? fmt(v / 1000, 1) + 'k' : fmt(v));
  const fmtKs = v => (v >= 1000 ? fmt(v / 1000, 1) + 'k' : fmt(v)); // steps in a narrow bar: 7.2k

  const pad = n => String(n).padStart(2, '0');
  const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dkey(d); };
  const todayKey = () => dkey(new Date());
  const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const tsFor = (k, time) => { const d = parseKey(k); const [h, m] = String(time || '12:00').split(':').map(Number); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); };
  // Now, moved to day k (to the millisecond, so things logged one after another keep their order).
  const nowFor = k => { if (k === todayKey()) return Date.now(); const n = new Date(), d = parseKey(k); d.setHours(n.getHours(), n.getMinutes(), n.getSeconds(), n.getMilliseconds()); return d.getTime(); };

  function norm(s) {
    return String(s || '').normalize('NFKD').toLowerCase()
      .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '') // accents, Arabic diacritics, tatweel
      .replace(/ٱ/g, 'ا').replace(/ة/g, 'ه').replace(/[ىی]/g, 'ي')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  // A word may end in ا or ه/ة for the same dish (شاورما، شاورمه، شاورمة), so both endings match.
  const finA = s => s.replace(/[اه](?= |$)/g, 'ه');
  const matches = (q, ...fields) => {
    const toks = norm(q).split(' ').filter(Boolean), h = norm(fields.join(' ')), h2 = finA(h);
    return toks.every(w => h.includes(w) || h2.includes(finA(w)));
  };

  /* ================= i18n ================= */
  const lang = () => (S && S.settings && I18N[S.settings.lang]) ? S.settings.lang : 'ar';
  const isRTL = () => I18N[lang()].dir === 'rtl';
  const loc = () => I18N[lang()].locale;
  function t(key, vars) {
    let s = I18N[lang()].s[key];
    if (s == null) s = I18N.en.s[key];
    if (s == null) s = key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : vars[k]));
    return s;
  }
  const T = (k, v) => esc(t(k, v));
  // Like T, but the values are markup already (numbers wrapped for direction), so only the text is escaped.
  const TH = (k, v) => esc(t(k)).replace(/\{(\w+)\}/g, (_, x) => (v[x] == null ? '' : v[x]));
  const hitLine = n => (n ? T('daysHit', { days: tn('days', n) }) : T('daysHitNone'));
  const DTF = {};
  const dtf = o => { const key = loc() + JSON.stringify(o); return DTF[key] || (DTF[key] = new Intl.DateTimeFormat(loc(), o)); };
  function fmtDate(k, withDay) {
    const d = parseKey(k), o = withDay ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long' };
    if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    return dtf(o).format(d);
  }
  const weekdayName = (k, style) => dtf({ weekday: style || (lang() === 'ar' ? 'long' : 'short') }).format(parseKey(k));
  const wdShort = k => t('wdShort').split('|')[parseKey(k).getDay()];
  const PR = {};
  function tn(key, n) { // plural phrase: "3 أيام", "يومين", "12 يومًا"
    const forms = I18N[lang()].s[key] || I18N.en.s[key];
    const pr = PR[lang()] || (PR[lang()] = new Intl.PluralRules(lang()));
    return String(forms[pr.select(n)] || forms.other).replace('{n}', fmt(n, 2));
  }
  // "5 حبات", "شريحتين", "150 g": an amount with its unit, in proper Arabic plural forms.
  const qtyUnit = (n, u) => (I18N.en.s['n_' + u] ? tn('n_' + u, round(n, 2)) : `${fmt(n, 1)} ${unitLabel(u)}`.trim());
  const dayName = n => dtf({ weekday: 'long' }).format(new Date(2026, 0, 4 + n)); // 4 Jan 2026 is a Sunday
  const fmtTime = ts => dtf({ hour: 'numeric', minute: '2-digit' }).format(new Date(ts));
  const monthName = (y, m) => dtf({ month: 'long', year: 'numeric' }).format(new Date(y, m, 1));
  function fmtRange(a, b) {
    const da = parseKey(a), db = parseKey(b);
    if (da.getMonth() === db.getMonth()) return `${da.getDate()} – ${dtf({ day: 'numeric', month: 'long' }).format(db)}`;
    return `${dtf({ day: 'numeric', month: 'short' }).format(da)} – ${dtf({ day: 'numeric', month: 'short' }).format(db)}`;
  }
  function relDay(k) {
    const tk = todayKey();
    if (k === tk) return t('today');
    if (k === addDays(tk, -1)) return t('yesterday');
    if (k === addDays(tk, 1)) return t('tomorrow');
    return weekdayName(k, 'long');
  }
  const unitLabel = u => (UNITS.includes(u) ? t('u_' + u) : String(u || ''));

  /* ================= State ================= */
  function defaultState() {
    return {
      v: 2, onboarded: false, demo: false,
      settings: { lang: 'ar', name: '', weekStart: 0, restDays: [], autoKcal: true, ai: { provider: 'none', key: '', model: '', base: '' },
        // What the person chose to follow (each one optional), and whether they've seen the setup step that asks.
        track: { workouts: true, watch: false, steps: false }, trackAsked: false,
        // An optional end-of-day reminder at a time the person picks (off until they turn it on).
        remind: { on: false, time: '21:30' } },
      goals: { k: 2110, p: 150, f: 70, c: 220, water: 3000, steps: 8000 },
      profile: { sex: 'male', age: 30, height: 170, weight: 75, activity: 1.55, goal: 'maintain', rate: 0.5 },
      foods: [], meals: [], days: {}, weeks: {},
      conflicts: [], // versions set aside when two devices changed the same thing (see js/sync.js)
    };
  }
  // A record without an id gets one from its content, so every device gives it the same one.
  const idFor = (x, i) => 'x' + SYNC.print(x) + (i ? i.toString(36) : '');
  const withIds = a => a.map((x, i) => (x.id ? x : Object.assign({ id: idFor(x, i) }, x)));
  function migrate(d) {
    const o = Object.assign(defaultState(), d);
    o.settings = Object.assign(defaultState().settings, d.settings || {});
    o.settings.ai = Object.assign(defaultState().settings.ai, (d.settings && d.settings.ai) || {});
    const hadTrack = !!(d.settings && d.settings.track && typeof d.settings.track === 'object');
    o.settings.track = Object.assign(defaultState().settings.track, hadTrack ? d.settings.track : {});
    for (const k of Object.keys(o.settings.track)) o.settings.track[k] = !!o.settings.track[k];
    const rm = (d.settings && d.settings.remind) || {};
    o.settings.remind = { on: !!rm.on, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(rm.time) ? rm.time : '21:30' };
    o.goals = Object.assign(defaultState().goals, d.goals || {});
    o.profile = Object.assign(defaultState().profile, d.profile || {});
    if (!Array.isArray(o.settings.restDays)) o.settings.restDays = [];
    ['foods', 'meals', 'conflicts'].forEach(k => { o[k] = Array.isArray(o[k]) ? withIds(o[k].filter(x => x && typeof x === 'object')) : []; });
    delete o._sync;
    if (!o.weeks || typeof o.weeks !== 'object') o.weeks = {};
    if (!o.days || typeof o.days !== 'object' || Array.isArray(o.days)) o.days = {};
    for (const k of Object.keys(o.days)) {
      const x = o.days[k] || {};
      o.days[k] = {
        log: Array.isArray(x.log) ? withIds(x.log.filter(e => e && e.per && isFinite(e.qty))) : [],
        water: Array.isArray(x.water) ? withIds(x.water.filter(w => w && isFinite(w.ml))) : [],
        workouts: Array.isArray(x.workouts) ? x.workouts.map((w, i) => normWorkout(w && !w.id ? Object.assign({ id: idFor(w, i) }, w) : w, k)).filter(Boolean) :
          (+x.steps > 0 ? [{ id: 'steps' + k, type: 'other', mins: null, kcal: round(+x.steps * 0.04), t: parseKey(k).getTime() + 12 * 3600000, legacy: true }] : []),
        weight: +x.weight > 0 ? +x.weight : null,
        burn: +x.burn > 0 ? Math.round(+x.burn) : null, // the day's total burn from the watch
        // The day's steps, typed in from a watch or phone. (Version 1's steps were turned into a workout above.)
        steps: Array.isArray(x.workouts) && +x.steps > 0 ? Math.min(200000, Math.round(+x.steps)) : null,
        eod: +x.eod > 0 ? +x.eod : null, // when the day was last reviewed in "End of day"
      };
    }
    // Data from before the tracking preferences: someone already set up has seen enough setup, and anyone
    // who used the watch total keeps seeing it.
    if (!hadTrack) {
      if (o.onboarded && !(d.settings && 'trackAsked' in d.settings)) o.settings.trackAsked = true;
      if (Object.values(o.days).some(x => x.burn > 0)) o.settings.track.watch = true;
      if (Object.values(o.days).some(x => x.steps > 0)) o.settings.track.steps = true;
    }
    o.settings.trackAsked = !!o.settings.trackAsked;
    const sg = num(o.goals.steps); o.goals.steps = sg >= 500 && sg <= 100000 ? Math.round(sg) : 8000;
    // Version 1 kept weight in the weekly rating; it now lives on the day.
    for (const [ws, c] of Object.entries(o.weeks)) {
      if (c && +c.w > 0) {
        const has = Array.from({ length: 7 }, (_, i) => addDays(ws, i)).some(k => o.days[k] && o.days[k].weight);
        if (!has) { o.days[ws] = o.days[ws] || { log: [], water: [], workouts: [], weight: null, burn: null, steps: null }; o.days[ws].weight = +c.w; }
        delete c.w;
      }
    }
    o.v = 2;
    return o;
  }
  // A workout as stored: kcal and minutes are optional (a weights session can be just its exercises).
  function normWorkout(w, k) {
    if (!w || typeof w !== 'object') return null;
    const kcal = num(w.kcal), mins = num(w.mins);
    const o = { id: String(w.id || uid()), type: WTYPES.includes(w.type) ? w.type : 'other', t: +w.t || parseKey(k).getTime() + 12 * 3600000,
      mins: mins > 0 ? Math.round(mins) : null, kcal: kcal > 0 ? Math.round(kcal) : null, name: w.name ? String(w.name).slice(0, 40) : null };
    if (w.legacy) o.legacy = true;
    if (o.type === 'gym') {
      o.day = SPLIT.includes(w.day) ? w.day : null;
      o.ex = (Array.isArray(w.ex) ? w.ex : []).filter(e => e && MUSCLES[e.g]).map((e, i) => ({
        id: String(e.id || idFor(e, i)), g: e.g, p: MUSCLES[e.g].includes(e.p) ? e.p : MUSCLES[e.g][0], eq: EQUIP.includes(e.eq) ? e.eq : null,
        name: e.name ? String(e.name).slice(0, 40) : null,
        sets: (Array.isArray(e.sets) ? e.sets : []).map(s => ({ w: num(s && s.w) > 0 ? round(num(s.w), 2) : null, r: num(s && s.r) > 0 ? Math.round(num(s.r)) : null })).filter(s => s.w || s.r),
      })).filter(e => e.sets.length);
    }
    return o.kcal || o.mins || (o.ex && o.ex.length) ? o : null;
  }
  // Saved data that can't be read is never overwritten silently: a copy is kept aside first, so a bug in
  // reading it costs a fix, not the data.
  const RESCUE_KEY = STORE_KEY + ':rescue';
  function load() {
    let raw = null;
    try { raw = disk.first = localStorage.getItem(STORE_KEY); } catch (e) { return null; }
    if (!raw) return null;
    try { const d = JSON.parse(raw), s = migrate(d); disk.took(raw, d); return s; } catch (e) {
      try { localStorage.setItem(RESCUE_KEY, raw); } catch (e2) { /* nowhere to keep it */ }
      console.warn('Qoot: saved data could not be read; a copy was kept as', RESCUE_KEY, e);
      return null;
    }
  }
  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer); saveTimer = 0;
    disk.write();
    cloudNote();
  }
  // What this browser keeps, in one value so its parts always match: the data, `rec` (what the account had
  // when last seen, see "A copy in your account") and which tabs' writes it already includes. Another tab may
  // have saved since this one last did; its changes are merged in before writing, never written over.
  const disk = {
    tab: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), n: 0, seen: {}, raw: null, first: null, at: null, rec: null, news: false, extra: false, full: false,
    pack() {
      const w = [this.tab, ++this.n]; delete this.seen[this.tab]; this.seen[this.tab] = this.n;
      const tabs = Object.keys(this.seen); if (tabs.length > 40) tabs.slice(0, tabs.length - 40).forEach(k => delete this.seen[k]);
      return JSON.stringify(Object.assign({}, S, { _sync: { w, seen: this.seen, rec: this.rec } }));
    },
    took(raw, d) { const y = (d && d._sync) || {}; this.raw = raw; this.at = y.w || null; Object.assign(this.seen, y.seen); this.rec = y.rec || null; },
    // Data came to this browser from another tab after this one opened empty: this one has to start again with it.
    unseen() { try { const now = localStorage.getItem(STORE_KEY); return !!now && !this.raw && now !== this.first && !real(); } catch (e) { return false; } },
    refresh() {
      let now;
      try { now = localStorage.getItem(STORE_KEY); } catch (e) { return true; }
      if (!now || !this.raw || now === this.raw) return true;
      if (!this.absorb(now)) return false;
      if (this.news) { if (sheets.length) CL.renderLater = true; else render(); }
      return true;
    },
    write() {
      try {
        if (this.unseen()) { location.reload(); return; }
        const now = localStorage.getItem(STORE_KEY);
        if (now && now !== this.raw && (this.raw || now !== this.first) && !this.absorb(now)) return;
        const raw = this.pack(); localStorage.setItem(STORE_KEY, raw); this.raw = raw; this.at = [this.tab, this.n];
        if (this.full) { this.full = false; storePaint(); }
      } catch (e) { if (!this.full) { toast(t('storageWarn')); this.full = true; storePaint(); } }
    },
    // Another tab's save. True when it was merged in; false when that tab moved to another account or the
    // tour, and this one has to start again.
    absorb(raw) {
      let d; try { d = JSON.parse(raw); } catch (e) { return true; }
      const y = d._sync || {}, theirs = y.rec || null;
      if (!!d.demo !== !!S.demo || (this.rec && this.rec.uid) !== (theirs && theirs.uid)) {
        if (real() && pendingDocs().length) holdFor(this.rec && this.rec.uid);
        location.reload(); return false;
      }
      const sawMine = !!this.at && (y.seen || {})[this.at[0]] >= this.at[1], mine = chunksOf(S), other = chunksOf(migrate(d)), was = sawMine ? chunksOf(migrate(JSON.parse(this.raw))) : null;
      let changed = false; const ids = [...new Set([...Object.keys(mine), ...Object.keys(other)])];
      for (const id of ids) if (mergeDoc(id, was ? SYNC.index(SYNC.split(id, was[id])) : null, SYNC.split(id, other[id])).changed) changed = true;
      const now = chunksOf(S); this.news = changed; // something for this tab to show…
      this.extra = [...new Set([...ids, ...Object.keys(now)])].some(id => !SYNC.sameIndex(SYNC.index(SYNC.split(id, now[id])), SYNC.index(SYNC.split(id, other[id])))); // …and something the other tab lacks
      if (this.rec && theirs) for (const id of Object.keys(theirs.docs)) { const a = this.rec.docs[id], b = theirs.docs[id]; if (!a || revNo(b.r) > revNo(a.r)) this.rec.docs[id] = b; else if (b.sent && b.r === a.r) a.sent = SYNC.remember(a.sent, b.sent); }
      for (const k of Object.keys(y.seen || {})) this.seen[k] = Math.max(this.seen[k] || 0, y.seen[k]);
      this.raw = raw; this.at = y.w || null;
      return true;
    },
  };
  // The copy in your Claude account (see "A copy in your Claude account" below).
  // state: none (not on the Claude link) · wait (connecting) · on (saving there) · local (this browser only) · fail (retrying)
  // On the Qoot server (not the Claude link, not the single-file build): accounts, and data kept per account.
  const ON_CLAUDE = !!(window.claude && typeof window.claude.use === 'function');
  const SERVER = !PREVIEW && !SINGLE && !ON_CLAUDE && /^https?:$/.test(location.protocol);
  const CL = { state: ON_CLAUDE || SERVER ? 'wait' : 'none', why: '', col: null, uid: null, get rec() { return disk.rec; }, set rec(r) { disk.rec = r; }, merged: false, load: false, late: false, got: null, busy: null, again: false, wipeAll: null, later: false, skip: new Set(), tries: 0, timer: 0, retry: 0, last: 0, readAt: 0 };
  // For typing set by set: saves a moment after the last key, and at once if the page is hidden.
  const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); };
  const flushSave = () => { if (saveTimer) save(); };
  let S = load();
  const firstRun = !S;
  if (!S) S = defaultState();

  const UI = {
    tab: 'home', date: todayKey(), expanded: false,
    dash: { mode: 'week', anchor: todayKey() },
    add: null, addTab: 'ai', lg: null, me: null, fe: null, qk: null, ci: null, wt: null, ai: null, off: null, scan: null,
    calc: { ppk: 2, fat: 25 },
    wkType: null, wkMins: '', wkKcal: '', wkName: '', wkDay: undefined, gym: null, burnIn: null,
    stepsIn: null, obStep: 1, trackBefore: null,
  };

  function dayGet(k, create) {
    let d = S.days[k];
    if (!d) { d = { log: [], water: [], workouts: [], weight: null, burn: null, steps: null }; if (create) S.days[k] = d; }
    return d;
  }
  function guessType() { const h = new Date().getHours(); return h >= 4 && h < 11 ? 'breakfast' : h < 16 && h >= 11 ? 'lunch' : h >= 16 && h < 19 ? 'snack' : 'dinner'; }

  /* ================= Photos (IndexedDB) ================= */
  const PHOTOS = new Map(), THUMBS = new Map();
  let idbWarned = false, dbP = null;
  function idbOpen() {
    if (!dbP) dbP = new Promise((res, rej) => {
      try {
        const r = indexedDB.open('qoot', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('photos');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    });
    return dbP;
  }
  async function idbDo(mode, fn) {
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction('photos', mode), st = tx.objectStore('photos'), out = fn(st);
      tx.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
      tx.onerror = () => rej(tx.error);
    });
  }
  // Each photo also gets a 24 x 24 copy, shown enlarged with hard pixels.
  function makeThumb(id, data) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = 24; c.height = 24;
          const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, 24, 24);
          THUMBS.set(id, c.toDataURL('image/png'));
        } catch (e) { /* keep the full photo */ }
        res();
      };
      img.onerror = () => res();
      img.src = data;
    });
  }
  async function setPhoto(id, data) { PHOTOS.set(id, data); await makeThumb(id, data); }
  let photosIn = false; // until then, only the data says there may be some
  async function loadPhotos() {
    try {
      const db = await idbOpen();
      const all = await new Promise((res, rej) => {
        const tx = db.transaction('photos'), st = tx.objectStore('photos'), keys = st.getAllKeys(), vals = st.getAll();
        tx.oncomplete = () => res(keys.result.map((k, i) => [k, vals.result[i]]));
        tx.onerror = () => rej(tx.error);
      });
      await Promise.all(all.map(([k, v]) => setPhoto(k, v)));
    } catch (e) { /* photos stay in memory only */ }
    photosIn = true;
    if (PHOTOS.size && !sheets.length) render();
  }
  async function putPhoto(data) {
    const id = 'ph_' + uid();
    await setPhoto(id, data);
    try { await idbDo('readwrite', st => st.put(data, id)); } catch (e) { if (!idbWarned) { idbWarned = true; toast(t('photoWarn')); } }
    return id;
  }
  async function gcPhotos() {
    if (S.demo) return; // during the tour, photos may belong to data set aside
    const used = new Set();
    S.meals.forEach(m => m.photo && used.add(m.photo));
    Object.values(S.days).forEach(d => d.log.forEach(e => e.photo && used.add(e.photo)));
    const aside = JSON.stringify(S.conflicts) + (localStorage.getItem(HELD_KEY) || '') + (localStorage.getItem(ASIDE_KEY) || ''); // versions and accounts set aside still need theirs
    for (const k of [...PHOTOS.keys()]) {
      if (used.has(k) || aside.includes(k)) continue;
      PHOTOS.delete(k); THUMBS.delete(k);
      try { await idbDo('readwrite', st => st.delete(k)); } catch (e) { /* ignore */ }
    }
  }
  // The photos of the data shown: another person's, set aside with their unsent changes, are not among them.
  const myPhotos = () => { const s = JSON.stringify(S); return [...PHOTOS].filter(([k]) => s.includes(k)); };
  const photoSrc = id => (id && PHOTOS.get(id)) || null;
  const thumbSrc = id => (id && (THUMBS.get(id) || PHOTOS.get(id))) || null;
  // Square-crops and shrinks a picked image so it stays small on the device.
  async function processImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const side = Math.min(img.naturalWidth, img.naturalHeight), out = Math.min(560, side);
      const c = document.createElement('canvas'); c.width = out; c.height = out;
      c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
      return c.toDataURL('image/jpeg', 0.82);
    } finally { URL.revokeObjectURL(url); }
  }

  /* ================= Food, meals, the log, weight ================= */
  const foodById = id => S.foods.find(f => f.id === id) || null;
  const mealById = id => S.meals.find(m => m.id === id) || null;
  const perUnit = f => { const a = +f.amt > 0 ? +f.amt : 1; return { k: (+f.k || 0) / a, p: (+f.p || 0) / a, f: (+f.f || 0) / a, c: (+f.c || 0) / a }; };
  const itemPer = it => { const f = foodById(it.fid); return f ? perUnit(f) : it.snap.per; };
  function mealTotal(m) {
    if (m.mode === 'manual') { const x = m.manual || {}; return { k: +x.k || 0, p: +x.p || 0, f: +x.f || 0, c: +x.c || 0 }; }
    return sum4((m.items || []).map(it => mul(itemPer(it), +it.amt || 0)));
  }
  const mealPer = m => mul(mealTotal(m), 1 / (+m.servings > 0 ? +m.servings : 1));
  const entryTotal = e => mul(e.per, e.qty);
  const dayTotals = k => { const d = S.days[k]; return d ? sum4(d.log.map(entryTotal)) : Z(); };
  const waterOf = k => { const d = S.days[k]; return d ? d.water.reduce((a, w) => a + w.ml, 0) : 0; };
  const workoutsOf = k => { const d = S.days[k]; return d && Array.isArray(d.workouts) ? d.workouts : []; };
  const stepsOf = k => { const d = S.days[k]; return d && d.steps > 0 ? d.steps : 0; };
  // Tracking preferences: workouts, the watch's daily total, steps. The Activity tab exists while any is on.
  const track = () => S.settings.track;
  const tracksActivity = () => { const x = track(); return x.workouts || x.watch || x.steps; };
  const burnedOf = k => workoutsOf(k).reduce((a, w) => a + (+w.kcal || 0), 0);
  // The watch's total for the day (resting + active, e.g. Garmin's "Total"). It already counts the workouts.
  const burnOf = k => { const d = S.days[k]; return d && d.burn > 0 ? d.burn : null; };
  // Burned minus eaten: above zero is a deficit, below zero a surplus. Only for days with the watch total and some food.
  const balanceOf = k => { const b = burnOf(k); return b && hasLog(k) ? b - dayTotals(k).k : null; };
  function balanceOver(days) {
    const tk = todayKey(), ks = days.filter(k => k <= tk && balanceOf(k) != null), total = ks.reduce((a, k) => a + balanceOf(k), 0);
    return { total, n: ks.length, avg: ks.length ? total / ks.length : null };
  }
  const validSets = e => (e && Array.isArray(e.sets) ? e.sets.filter(s => s && (s.w > 0 || s.r > 0)) : []);
  const gymSets = w => (w.ex || []).reduce((a, e) => a + validSets(e).length, 0);
  const partLabel = (g, p) => t('mp_' + g + '_' + p);
  const exKey = e => [e.g, e.p, e.eq || '', norm(e.name || '')].join('|');
  const exTitle = e => e.name || partLabel(e.g, e.p);
  const exSub = e => [e.name ? partLabel(e.g, e.p) : '', e.eq ? t('eq_' + e.eq) : ''].filter(Boolean).join(t('sep'));
  // Every weights session, newest first, with the day it belongs to.
  function gymHistory() {
    const out = [];
    for (const k of Object.keys(S.days)) for (const w of workoutsOf(k)) if (w.type === 'gym') out.push({ k, w });
    return out.sort((a, b) => (a.k === b.k ? (b.w.t || 0) - (a.w.t || 0) : a.k < b.k ? 1 : -1));
  }
  // The day that comes next in the split, going through the programs this person used lately:
  // Upper → Lower, Push → Pull → Legs, Anterior → Posterior, and Full Body after Full Body.
  // Someone who mixes programs (say Upper/Lower with Push/Pull/Legs) goes through them in that order.
  function nextSplitDay(hist) {
    const seen = hist.map(h => h.w.day).filter(Boolean).slice(0, 10);
    if (!seen.length) return null;
    const order = SPLIT_GROUPS.filter(g => g.some(d => seen.includes(d))).flat();
    return order[(order.indexOf(seen[0]) + 1) % order.length];
  }
  // "3 × 10 @ 30 kg", "10 / 9 / 8 @ 30 kg", "30kg × 10 / 35kg × 8", or "3 × 12" without weight.
  function setsLine(sets) {
    const v = sets.filter(s => s.w > 0 || s.r > 0); if (!v.length) return '';
    const reps = s => (s.r > 0 ? fmt(s.r) : '–');
    if (v.every(s => (s.w || 0) === (v[0].w || 0))) {
      const r = v.every(s => (s.r || 0) === (v[0].r || 0)) ? `${v.length} × ${reps(v[0])}` : v.map(reps).join(' / ');
      return v[0].w > 0 ? `${r} @ ${fmt(v[0].w, 2)} kg` : r;
    }
    return v.map(s => `${s.w > 0 ? fmt(s.w, 2) + 'kg' : '–'} × ${reps(s)}`).join(' / ');
  }
  // Sets for each muscle (and each part of it) over some days, and how many sessions trained it.
  function muscleVolume(days) {
    const out = {};
    Object.keys(MUSCLES).forEach(g => { out[g] = { sets: 0, sessions: 0, parts: {} }; });
    days.forEach(k => workoutsOf(k).forEach(w => {
      if (w.type !== 'gym') return;
      const hit = new Set();
      (w.ex || []).forEach(e => {
        const n = validSets(e).length; if (!n || !out[e.g]) return;
        out[e.g].sets += n; out[e.g].parts[e.p] = (out[e.g].parts[e.p] || 0) + n; hit.add(e.g);
      });
      hit.forEach(g => { out[g].sessions++; });
    }));
    return out;
  }
  const weightOf = k => { const d = S.days[k]; return d && d.weight > 0 ? d.weight : null; };
  const weightDays = () => Object.keys(S.days).filter(k => weightOf(k)).sort();
  const latestWeight = k => { const ks = weightDays().filter(x => x <= k); return ks.length ? [ks[ks.length - 1], weightOf(ks[ks.length - 1])] : null; };
  const hasLog = k => !!(S.days[k] && S.days[k].log.length);
  function goals() {
    const g = S.goals, k = S.settings.autoKcal ? Math.round(kcalOf({ p: +g.p || 0, c: +g.c || 0, f: +g.f || 0 })) : (+g.k || 0);
    return { k, p: +g.p || 0, f: +g.f || 0, c: +g.c || 0, water: +g.water || 0, steps: +g.steps || 0 };
  }
  const entryPhoto = e => e.photo || (e.kind === 'meal' && mealById(e.ref) ? mealById(e.ref).photo : null);

  /* ================= Weeks and periods ================= */
  // The week starts on the person's chosen day (0 = Sunday … 6 = Saturday).
  const weekStart = k => { const d = parseKey(k); d.setDate(d.getDate() - ((d.getDay() - S.settings.weekStart + 7) % 7)); return dkey(d); };
  const weekDays = s => Array.from({ length: 7 }, (_, i) => addDays(s, i));
  const isRest = k => S.settings.restDays.includes(parseKey(k).getDay());
  function periodDays(mode, anchor) {
    if (mode === 'week') return weekDays(weekStart(anchor));
    const d = parseKey(anchor), y = d.getFullYear();
    if (mode === 'month') { const m = d.getMonth(), n = new Date(y, m + 1, 0).getDate(); return Array.from({ length: n }, (_, i) => dkey(new Date(y, m, i + 1))); }
    const out = []; for (let x = new Date(y, 0, 1); x.getFullYear() === y; x.setDate(x.getDate() + 1)) out.push(dkey(x));
    return out;
  }
  function periodShift(mode, anchor, dir) {
    const d = parseKey(anchor);
    const a = mode === 'week' ? addDays(weekStart(anchor), 7 * dir)
      : mode === 'month' ? dkey(new Date(d.getFullYear(), d.getMonth() + dir, 1)) : dkey(new Date(d.getFullYear() + dir, 0, 1));
    const days = periodDays(mode, a), tk = todayKey(), last = days[days.length - 1];
    return days.includes(tk) ? tk : last < tk ? last : days[0];
  }
  function periodLabel(mode, anchor) {
    const tk = todayKey();
    if (mode === 'week') {
      const s = weekStart(anchor);
      if (s === weekStart(tk)) return t('thisWeek');
      if (s === weekStart(addDays(tk, -7))) return t('lastWeek');
      return fmtRange(s, addDays(s, 6));
    }
    const d = parseKey(anchor);
    return mode === 'month' ? monthName(d.getFullYear(), d.getMonth()) : String(d.getFullYear());
  }
  function stats(days) {
    const tk = todayKey(), past = days.filter(k => k <= tk), logged = past.filter(hasLog), g = goals();
    const avg = logged.length ? mul(sum4(logged.map(dayTotals)), 1 / logged.length) : null;
    const within = logged.filter(k => g.k > 0 && Math.abs(dayTotals(k).k - g.k) <= g.k * 0.1).length;
    const wd = past.filter(k => waterOf(k) > 0), xd = past.filter(k => burnedOf(k) > 0), wt = past.filter(weightOf), bd = past.filter(burnOf), sd = past.filter(stepsOf);
    return {
      past, logged, avg, within,
      watch: bd.length ? bd.reduce((a, k) => a + burnOf(k), 0) / bd.length : null, watchDays: bd.length, bal: balanceOver(days),
      water: wd.length ? wd.reduce((a, k) => a + waterOf(k), 0) / wd.length : null,
      waterHit: past.filter(k => g.water > 0 && waterOf(k) >= g.water).length,
      burned: xd.length ? xd.reduce((a, k) => a + burnedOf(k), 0) / xd.length : null,
      burnedTotal: past.reduce((a, k) => a + burnedOf(k), 0),
      steps: sd.length ? sd.reduce((a, k) => a + stepsOf(k), 0) / sd.length : null, stepsDays: sd.length,
      stepsHit: past.filter(k => g.steps > 0 && stepsOf(k) >= g.steps).length,
      wFirst: wt.length ? weightOf(wt[0]) : null, wLast: wt.length ? weightOf(wt[wt.length - 1]) : null, wDays: wt,
    };
  }
  function checkins(mode, days) {
    if (mode === 'week') { const s = days[0]; return S.weeks[s] ? [[s, S.weeks[s]]] : []; }
    const a = days[0], b = days[days.length - 1];
    return Object.entries(S.weeks).filter(([s, c]) => s >= a && s <= b && c && c.r > 0).sort((x, y) => (x[0] < y[0] ? -1 : 1));
  }
  function streak(hit) {
    let k = todayKey(), n = 0;
    if (!hit(k)) k = addDays(k, -1);
    while (hit(k) && n < 3660) { n++; k = addDays(k, -1); }
    return n;
  }

  /* ================= Pixel sprites ================= */
  // Every picture is drawn on a small grid: '#' takes the text colour, 'o' and 'x' the --s2 and --s3 colours.
  const SPR = {
    home: ['.....##.....', '....####....', '...######...', '..########..', '.##########.', '############', '.##########.', '.##########.', '.####..####.', '.####..####.', '.####..####.', '............'],
    drop: ['.....##.....', '.....##.....', '....####....', '....####....', '...######...', '..########..', '..#o######..', '.##o#######.', '.##o#######.', '.###o######.', '..########..', '...######...'],
    shoe: ['............', '..####......', '..####......', '..#####.....', '..#####.....', '..######....', '..#########.', '..##########', '.###########', '.###########', '.oo.oo.oo.oo', '............'],
    bike: ['............', '............', '............', '.....##.##..', '.....####...', '.....#..#...', '.....#..#...', '..#..#..##..', '.#.#..#.#.#.', '#...####...#', '.#.#....#.#.', '..#......#..'],
    swim: ['............', '............', '.##...##...#', '#..##...##..', '............', '.##...##...#', '#..##...##..', '............', '.##...##...#', '#..##...##..', '............', '............'],
    dumbbell: ['............', '............', '.##......##.', '.##......##.', '.##......##.', '.##########.', '.##########.', '.##......##.', '.##......##.', '.##......##.', '............', '............'],
    bolt: ['............', '......##....', '.....##.....', '....##......', '...#####....', '......##....', '.....##.....', '....##......', '...##.......', '............', '............', '............'],
    chart: ['............', '.........##.', '.........##.', '......##.##.', '......##.##.', '...##.##.##.', '...##.##.##.', '...##.##.##.', '##.##.##.##.', '##.##.##.##.', '############', '............'],
    sliders: ['............', '..##........', '############', '..##........', '............', '.......##...', '############', '.......##...', '............', '....##......', '############', '....##......'],
    plus: ['............', '.....##.....', '.....##.....', '.....##.....', '.....##.....', '.##########.', '.##########.', '.....##.....', '.....##.....', '.....##.....', '.....##.....', '............'],
    minus: ['............', '............', '............', '............', '............', '.##########.', '.##########.', '............', '............', '............', '............', '............'],
    x: ['............', '.##......##.', '.###....###.', '..###..###..', '...######...', '....####....', '....####....', '...######...', '..###..###..', '.###....###.', '.##......##.', '............'],
    chevL: ['............', '.......##...', '......###...', '.....###....', '....###.....', '...###......', '...###......', '....###.....', '.....###....', '......###...', '.......##...', '............'],
    star: ['.....##.....', '.....##.....', '....####....', '....####....', '############', '.##########.', '..########..', '...######...', '...######...', '..###..###..', '..##....##..', '.##......##.'],
    scale: ['............', '.##########.', '.#........#.', '.#.######.#.', '.#.#....#.#.', '.#.#.o..#.#.', '.#.######.#.', '.#........#.', '.#........#.', '.#........#.', '.##########.', '............'],
    sparkle: ['....#.......', '....#.......', '...###......', '.#######....', '...###......', '....#.......', '....#....#..', '.........#..', '.......#####', '.........#..', '.........#..', '............'],
    search: ['............', '..#####.....', '.##...##....', '.#.....#....', '.#.....#....', '.#.....#....', '.##...##....', '..#####.....', '......###...', '.......###..', '........###.', '.........##.'],
    barcode: ['............', '............', '#.##.#.##.##', '#.##.#.##.##', '#.##.#.##.##', '#.##.#.##.##', '#.##.#.##.##', '#.##.#.##.##', '#.##.#.##.##', '#.##.#.##.##', '............', '............'],
    pencil: ['.........##.', '........####', '.......####.', '......####..', '.....####...', '....####....', '...####.....', '..####......', '.o###.......', '.oo#........', '.ooo........', '............'],
    trash: ['....####....', '############', '............', '.##########.', '.#.#.##.#.#.', '.#.#.##.#.#.', '.#.#.##.#.#.', '.#.#.##.#.#.', '.#.#.##.#.#.', '.#........#.', '.##########.', '............'],
    camera: ['............', '....####....', '.##########.', '.#........#.', '.#..####..#.', '.#.##..##.#.', '.#.#....#.#.', '.#.##..##.#.', '.#..####..#.', '.#........#.', '.##########.', '............'],
    print: ['...######...', '...#....#...', '...#....#...', '############', '#..........#', '#.......oo.#', '#..........#', '############', '...#....#...', '...#....#...', '...######...', '............'],
    copy: ['............', '....#######.', '....#.....#.', '.######...#.', '.#....#...#.', '.#....#...#.', '.#....#####.', '.#....#.....', '.#....#.....', '.######.....', '............', '............'],
    download: ['.....##.....', '.....##.....', '.....##.....', '.....##.....', '..########..', '...######...', '....####....', '.....##.....', '............', '.##......##.', '.##########.', '............'],
    upload: ['.....##.....', '....####....', '...######...', '..########..', '.....##.....', '.....##.....', '.....##.....', '.....##.....', '............', '.##......##.', '.##########.', '............'],
    list: ['............', '.##.#######.', '.##.#######.', '............', '............', '.##.#######.', '.##.#######.', '............', '............', '.##.#######.', '.##.#######.', '............'],
    check: ['............', '............', '..........##', '.........##.', '........##..', '.......##...', '##....##....', '.##..##.....', '..####......', '...##.......', '............', '............'],
    breakfast: ['...#..#.....', '....#..#....', '...#..#.....', '............', '.########...', '.#########..', '.########.#.', '.########.#.', '.#########..', '..######....', '############', '............'],
    lunch: ['...#..#..#..', '....#..#..#.', '...#..#..#..', '............', '############', '############', '.##########.', '.##########.', '..########..', '...######...', '....####....', '...######...'],
    dinner: ['............', '.....##.....', '....####....', '..########..', '.##########.', '.##########.', '############', '############', '............', '############', '.##########.', '............'],
    snack: ['......#oo...', '.....#.oo...', '..###.####..', '.##########.', '############', '############', '############', '############', '.##########.', '.##########.', '..###..###..', '............'],
    cup: ['............', '............', '............', '............', '.##########.', '.#........#.', '.#oooooooo#.', '.#oooooooo#.', '..#oooooo#..', '..#oooooo#..', '...######...', '............'],
    glass: ['..#......#..', '..#......#..', '..#......#..', '..#......#..', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '..########..', '............'],
    can: ['....####....', '...######...', '...#....#...', '...#....#...', '...#oooo#...', '...#oooo#...', '...#oooo#...', '...#oooo#...', '...#oooo#...', '...#oooo#...', '...######...', '....####....'],
    bottle: ['....####....', '....#..#....', '....#..#....', '...#....#...', '..#......#..', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '..#oooooo#..', '..########..'],
    zz: ['#####', '...#.', '..#..', '.#...', '#####'],
    catSit: ['..............', '..#.....#.....', '..##...##.....', '..#######.....', '.#########....', '.##c###c##....', '.##o###o##....', '.#########....', '..#######.....', '...#####......', '..#######.....', '.#########....', '.#########..#.', '.##########.#.', '.###########..', '..##.###.##...'],
    plate: ['......................', '.f.f.....rrrr.......f.', '.f.f...rrrrrrrr....ff.', '.f.f..rrpppppprr...ff.', '.fff..rppccccppr...ff.', '..f..rrpccccccprr..ff.', '..f..rrpccccccprr..ff.', '..f..rrpccccccprr..f..', '..f..rrpccccccprr..f..', '..f...rppccccppr...f..', '..f...rrpppppprr...f..', '..f....rrrrrrrr....f..', '..f......rrrr......f..', '......ssssssssss......'],
    catSleep: ['..........z.........', '.#.#.....z..........', '.###................', '#####...............', '#-#-######..........', '################....', '.################...', '.#################..', '..################..', '...##############...'],
  };
  const CAT_PAL = { '#': '#151627', o: '#e58fbf', c: '#f6d9e8', '-': '#5d5880', z: '#eed6a7' };
  const PLATE_PAL = { f: '#eed6a7', r: '#f6eaf1', p: '#e3cbdd', c: '#d2b1cb', s: '#5e3d69' };
  const SPR_CACHE = {};
  function sprPaths(name) {
    if (SPR_CACHE[name]) return SPR_CACHE[name];
    const rows = name === 'chevR' ? SPR.chevL.map(r => [...r].reverse().join('')) : SPR[name];
    const h = rows.length, w = rows[0].length, by = {};
    rows.forEach((r, y) => {
      for (let x = 0; x < w;) {
        const ch = r[x]; if (ch === '.') { x++; continue; }
        let x2 = x; while (x2 < w && r[x2] === ch) x2++;
        (by[ch] = by[ch] || []).push(`M${x} ${y}h${x2 - x}v1h-${x2 - x}z`); x = x2;
      }
    });
    return (SPR_CACHE[name] = { w, h, by });
  }
  function spr(name, cls = 'spr', pal) {
    if (name === 'chevStart') name = isRTL() ? 'chevR' : 'chevL'; else if (name === 'chevEnd') name = isRTL() ? 'chevL' : 'chevR';
    const s = sprPaths(name);
    const fill = ch => (pal && pal[ch] ? `fill="${pal[ch]}"` : ch === '#' ? 'fill="currentColor"' : `style="fill:var(--s${ch === 'o' ? 2 : 3})"`);
    return `<svg class="${cls}" viewBox="0 0 ${s.w} ${s.h}" aria-hidden="true" shape-rendering="crispEdges">${Object.entries(s.by).map(([ch, d]) => `<path ${fill(ch)} d="${d.join('')}"/>`).join('')}</svg>`;
  }
  const typeSpr = ty => spr(TYPES.includes(ty) ? ty : 'lunch');

  // The moon fills like a waxing moon as the day's calories reach the goal; past the goal it turns rosy.
  const CRATERS = [[13, 4], [14, 4], [13, 5], [6, 7], [7, 7], [6, 8], [7, 8], [11, 10], [15, 11], [16, 11], [8, 13], [9, 13], [8, 14], [13, 15], [14, 15], [5, 11]];
  function moon(pct, N = 21, cls = 'moon', future = false) {
    const p = Math.max(0, Math.min(1, pct || 0)), over = pct > 1.05, r = N / 2, crater = new Set(N === 21 ? CRATERS.map(([x, y]) => x + ',' + y) : []);
    const C = future ? { L: '#2a2d47', l: '#2a2d47', D: '#1f2135', d: '#1f2135' } : over ? { L: '#f1a8c8', l: '#d98aab', D: '#2c2f4a', d: '#25273f' } : { L: '#eed6a7', l: '#d3b784', D: '#2c2f4a', d: '#25273f' };
    const runs = { L: [], l: [], D: [], d: [] };
    for (let y = 0; y < N; y++) {
      const dy = y + 0.5 - r, w = Math.sqrt(Math.max(0, r * r - dy * dy)); if (w < 0.5) continue;
      const xT = r + w * Math.cos(Math.PI * p);
      let cur = null, x0 = 0;
      for (let x = 0; x <= N; x++) {
        let c = null;
        if (x < N && Math.abs(x + 0.5 - r) <= w) { const lit = x + 0.5 >= xT && p > 0.001; c = crater.has(x + ',' + y) ? (lit ? 'l' : 'd') : (lit ? 'L' : 'D'); }
        if (c !== cur) { if (cur) runs[cur].push(`M${x0} ${y}h${x - x0}v1h-${x - x0}z`); cur = c; x0 = x; }
      }
    }
    return `<svg class="${cls}" viewBox="0 0 ${N} ${N}" aria-hidden="true" shape-rendering="crispEdges">${Object.entries(runs).filter(([, a]) => a.length).map(([k, a]) => `<path fill="${C[k]}" d="${a.join('')}"/>`).join('')}</svg>`;
  }
  // A pixel glass that fills with water.
  function glassPic(pct) {
    const W = 14, H = 20, p = Math.max(0, Math.min(1, pct)), level = Math.round(p * 16), out = { w: [], s: [], h: [] };
    for (let y = 1; y < H - 1; y++) {
      const inset = y > 12 ? 2 : y > 6 ? 1 : 0, L = 1 + inset, R = W - 2 - inset;
      out.w.push(`M${L} ${y}h1v1h-1z`, `M${R} ${y}h1v1h-1z`);
      if (y >= H - 2 - level && y < H - 2) out[y === H - 2 - level ? 'h' : 's'].push(`M${L + 1} ${y}h${R - L - 1}v1h-${R - L - 1}z`);
    }
    out.w.push(`M3 ${H - 2}h${W - 6}v1h-${W - 6}z`);
    return `<svg class="glass" viewBox="0 0 ${W} ${H}" aria-hidden="true" shape-rendering="crispEdges"><path fill="#9fd4ea" d="${out.w.join('')}"/><path fill="#59b3d6" d="${out.s.join('')}"/><path fill="#a9e2f5" d="${out.h.join('')}"/></svg>`;
  }
  // The onboarding picture: a cat sitting in front of a full pixel moon.
  function nightScene() {
    const inner = svg => svg.replace(/^<svg[^>]*>|<\/svg>$/g, '');
    const stars = [[3, 3], [7, 1], [22, 16], [2, 12], [17, 2]].map(([x, y]) => `M${x} ${y}h1v1h-1z`).join('');
    return `<svg class="scene" viewBox="0 0 26 22" aria-hidden="true" shape-rendering="crispEdges"><path fill="#774f83" d="M1 0h24v1h1v20h-1v1H1v-1H0V1h1z"/><path fill="#eed6a7" d="${stars}"/>
      <g transform="translate(11 2)">${inner(moon(1, 13))}</g><g transform="translate(5 6)">${inner(spr('catSit', 'x', CAT_PAL))}</g></svg>`;
  }
  const wordmark = (cls = 'wm') => `<svg class="${cls}" viewBox="${WM.vb}" role="img" aria-label="${T('appName')}" shape-rendering="crispEdges"><path fill="currentColor" d="${WM.body}"/><path fill="#de76ad" d="${WM.dots}"/></svg>`;
  const closeBtn = () => `<button type="button" class="icon-btn" data-act="closeSheet" aria-label="${T('close')}">${spr('x')}</button>`;
  // Segmented pixel bar: n blocks, lit in proportion.
  function pbar(m, pct, n = 12) {
    const on = Math.round(Math.max(0, Math.min(1, pct)) * n);
    return `<span class="pbar b-${m}${pct > 1.0001 ? ' over' : ''}" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i${i < on ? ' class="on"' : ''}></i>`).join('')}</span>`;
  }
  // Macro badges: a coloured letter, then grams.
  const mbadges = n => `<span class="mbs" aria-label="${esc(`${t('protein')} ${fmtG(n.p)}g${t('sep')}${t('fat')} ${fmtG(n.f)}g${t('sep')}${t('carbs')} ${fmtG(n.c)}g`)}">${MACROS.map(m => `<span class="mb m-${m}"><i>${T('l' + m)}</i><b dir="ltr">${fmtG(n[m])}</b></span>`).join('')}</span>`;
  const thumb = (photoId, type) => { const src = thumbSrc(photoId); return `<span class="thumb">${src ? `<img src="${esc(src)}" alt="">` : typeSpr(type)}</span>`; };

  /* ================= Shell ================= */
  const appEl = document.getElementById('app');
  const sheetRoot = document.getElementById('sheets');
  const toastEl = document.getElementById('toast');
  const VIEWS = { home: viewHome, water: viewWater, workout: viewWorkout, reports: viewReports, settings: viewSettings };

  function render() {
    document.documentElement.lang = lang();
    document.documentElement.dir = I18N[lang()].dir;
    if (UI.tab === 'workout' && !tracksActivity()) UI.tab = 'home';
    appEl.innerHTML = needAuth() ? viewAuth() : S.onboarded ? `<main class="view view-${UI.tab}" id="view">${VIEWS[UI.tab]()}</main>${nav()}` : CL.load ? viewLoading() : UI.obStep === 2 ? viewTrackSetup() : viewOnboarding();
    afterRender();
  }
  function nav() {
    const items = [['home', 'home'], ['water', 'drop'], ['workout', 'dumbbell'], ['reports', 'chart'], ['settings', 'sliders']].filter(([id]) => id !== 'workout' || tracksActivity());
    return `<nav class="nav" aria-label="${T('navLabel')}"><div class="nav-in" style="--n:${items.length}">${items.map(([id, ic]) => {
      const on = UI.tab === id;
      return `<button type="button" class="nv${on ? ' on' : ''}" id="tab-${id}" data-act="tab" data-tab="${id}" aria-label="${T('tab_' + id)}"${on ? ' aria-current="page"' : ''}>${spr(ic)}<span>${T('tab_' + id)}</span></button>`;
    }).join('')}</div></nav>`;
  }
  // Qoot is still a beta site: a small tag beside the name, and a note (with the source code link) where people sign in and in Settings.
  const betaTag = () => `<span class="beta-tag">${T('beta')}</span>`;
  const betaNote = () => `<p class="fine center beta-note">${T('betaNote')}${REPO_URL ? ` <a href="${esc(REPO_URL)}" target="_blank" rel="noopener" dir="ltr">${esc(REPO_URL.replace(/^https?:\/\//, ''))}</a>` : ''}</p>${SERVER ? `<p class="fine center"><a href="privacy.html" target="_blank" rel="noopener">${T('privacy')}</a></p>` : ''}`;
  const topbar = (end = '') => `<header class="top"><div class="brand">${wordmark()}${betaTag()}</div>${end}</header>${storeBar()}${CL.late ? `<p class="fine center" role="status">${T('loadLate')}</p>` : ''}`;
  // Shown on every tab for as long as saving on this device fails.
  const storeBar = () => (disk.full ? `<div class="demo-bar backup-bar" id="store-bar"><span>${T('storageBar')}</span><button type="button" class="btn sm" data-act="exportFile">${T('backupNow')}</button></div>` : '');
  function storePaint() { // in place: many saves draw nothing, and someone may be typing
    const bar = document.getElementById('store-bar'), top = appEl.querySelector('.top');
    if (bar) bar.remove();
    if (top) top.insertAdjacentHTML('afterend', storeBar());
  }
  const dateChip = () => `<label class="date-chip"><b>${esc(relDay(UI.date))}</b><small>${esc(fmtDate(UI.date))}</small><input type="date" id="date-input" value="${UI.date}" data-ch="dateInput" aria-label="${T('pickDate')}"></label>`;
  const dateNav = () => `<div class="dnav"><button type="button" class="icon-btn" data-act="day" data-d="-1" aria-label="${T('prevDay')}">${spr('chevStart')}</button>${dateChip()}<button type="button" class="icon-btn" data-act="day" data-d="1" aria-label="${T('nextDay')}">${spr('chevEnd')}</button></div>`;
  const typeChips = (cur, act, allowNone) => `<div class="chips" role="radiogroup" aria-label="${T('mealType')}">${TYPES.map(ty =>
    `<button type="button" class="chip${ty === cur ? ' on' : ''}" role="radio" aria-checked="${ty === cur}" data-act="${act}" data-v="${ty}"${allowNone ? ' data-none="1"' : ''}>${typeSpr(ty)}<span>${T('type_' + ty)}</span></button>`).join('')}</div>`;
  function chipOn(el, multi) {
    if (multi) { el.classList.toggle('on'); el.setAttribute('aria-pressed', el.classList.contains('on')); return; }
    el.parentElement.querySelectorAll('.chip,.sg').forEach(c => {
      const on = c === el;
      c.classList.toggle('on', on);
      if (c.hasAttribute('aria-checked')) c.setAttribute('aria-checked', on);
      if (c.hasAttribute('aria-pressed')) c.setAttribute('aria-pressed', on);
    });
  }
  const seg = (act, opts, cur, cls = '') => `<div class="segs ${cls}" role="radiogroup">${opts.map(([v, label, ic]) =>
    `<button type="button" class="sg${v === cur ? ' on' : ''}" role="radio" aria-checked="${v === cur}" data-act="${act}" data-v="${v}">${ic ? spr(ic) : ''}<span>${esc(label)}</span></button>`).join('')}</div>`;

  /* ================= Home ================= */
  function viewHome() {
    const k = UI.date, tot = dayTotals(k), g = goals(), burned = burnedOf(k);
    const demo = S.demo ? `<div class="demo-bar"><span>${T('demoBanner')}</span><button type="button" class="btn sm" data-act="endDemo">${T('demoStart')}</button></div>` : '';
    return `${topbar(dateChip())}${installBar()}${demo}${backupBar()}${conflictBar()}${weekStrip()}${heroCard(tot, g, burned, k)}${tiles(k, g, burned)}${eodButton(k)}${mealsSection(k)}
      ${dayGet(k).log.length ? `<button type="button" class="fab" id="fab" data-act="openAdd" aria-label="${T('addMeal')}">${spr('plus')}</button>` : ''}`;
  }
  function weekStrip() {
    const ws = weekStart(UI.date), tk = todayKey(), g = goals();
    return `<section class="week" aria-label="${T('week')}">
      <div class="wk-h"><button type="button" class="icon-btn sm" data-act="week" data-d="-1" aria-label="${T('prevWeek')}">${spr('chevStart')}</button><span>${esc(periodLabel('week', UI.date))}</span><button type="button" class="icon-btn sm" data-act="week" data-d="1" aria-label="${T('nextWeek')}">${spr('chevEnd')}</button></div>
      <div class="wdays">${weekDays(ws).map(k => {
        const sel = k === UI.date, future = k > tk, pct = g.k > 0 ? dayTotals(k).k / g.k : 0;
        return `<button type="button" class="wd${sel ? ' sel' : ''}${k === tk ? ' today' : ''}${isRest(k) ? ' rest' : ''}" data-act="pickDay" data-k="${k}" aria-pressed="${sel}" aria-label="${esc(fmtDate(k, true))}${isRest(k) ? ' — ' + T('restDay') : ''}">
          <span class="wd-n">${esc(wdShort(k))}</span>${moon(pct, 11, 'moon-s', future)}<b>${parseKey(k).getDate()}${isRest(k) ? spr('zz', 'zz') : ''}</b></button>`;
      }).join('')}</div></section>`;
  }
  // Without a watch total, workout calories are earned back on top of the goal. With one, they're
  // already inside it, so the goal stays put and the line shows the day's deficit instead.
  function heroCard(tot, g, burned, k) {
    const watch = burnOf(k), bal = balanceOf(k);
    const goalX = g.k + (watch ? 0 : burned), pct = goalX > 0 ? tot.k / goalX : 0, left = goalX - tot.k;
    const balLine = watch ? `<p class="hero-bal" id="cal-bal"><span>${T('watchBurn')} <b dir="ltr">${fmt(watch)}</b></span>${bal != null ? `${esc(t('sep'))}<span>${balWord(bal, k)} <b dir="ltr" class="${bal >= 0 ? 'def' : 'sur'}">${fmt(Math.abs(bal))}</b></span>` : ''}</p>` : '';
    const rows = MACROS.map(m => `<div class="mrow m-${m}"><span class="mlbl"><i>${T('l' + m)}</i>${T(MNAME[m])}</span>${pbar(m, g[m] ? tot[m] / g[m] : 0)}<span class="mval" dir="ltr" id="mv-${m}"><b>${fmt(tot[m])}</b>/${fmt(g[m])}g</span></div>`).join('');
    return `<section class="card hero" aria-label="${T('calories')}">
      <div class="hero-top">${moon(pct, 21, 'moon-big')}
        <div class="hero-b"><span class="hero-l">${T('calories')}</span><p class="hero-n" id="cal-n"><span dir="ltr"><b>${fmt(tot.k)}</b><span>/ ${fmt(goalX)} kcal</span></span></p>
          <p class="hero-s" id="cal-left">${T(left < 0 ? 'overBy' : 'leftOf', { n: fmt(Math.abs(left)) + ' kcal' })}</p>
          ${balLine || (burned > 0 ? `<p class="hero-burn" id="cal-burn">${T('burnedToday', { n: fmt(burned) + ' kcal' })}</p>` : '')}</div></div>
      <div class="mrows">${rows}</div></section>`;
  }
  function tiles(k, g, burned) {
    const w = waterOf(k), list = workoutsOf(k), n = list.length, wt = weightOf(k), last = wt ? null : latestWeight(k);
    const sets = list.reduce((a, x) => a + (x.type === 'gym' ? gymSets(x) : 0), 0);
    const act = !n ? `<b class="cta">${T('logWorkout')}</b>`
      : burned > 0 ? `<b dir="ltr">${fmt(burned)}<small> kcal</small></b><span class="tsub">${esc(tn('sessions', n))}</span>`
        : `<b class="tw">${esc(tn('sessions', n))}</b>${sets ? `<span class="tsub">${esc(tn('n_set', sets))}</span>` : ''}`;
    const tr = track(), watch = burnOf(k), st = stepsOf(k);
    // With only the watch followed, the activity tile shows the watch's total instead of workouts.
    const actWatch = !tr.workouts ? (watch ? `<b dir="ltr">${fmt(watch)}<small> kcal</small></b><span class="tsub">${T('watchBurn')}</span>` : `<b class="cta">${T('watchLog')}</b>`) : act;
    const tilesHtml = [
      `<button type="button" class="tile t-w" data-act="tab" data-tab="water">${spr('drop')}<span class="tl">${T('water')}</span><b dir="ltr">${fmtL1(w)}<small> / ${fmtL1(g.water)} L</small></b>${pbar('w', g.water ? w / g.water : 0, 8)}</button>`,
      tr.workouts || tr.watch ? `<button type="button" class="tile t-x" data-act="tab" data-tab="workout">${spr('dumbbell')}<span class="tl">${T('workout')}</span>${actWatch}</button>` : '',
      tr.steps ? `<button type="button" class="tile t-s" id="steps-tile" data-act="tab" data-tab="workout">${spr('shoe')}<span class="tl">${T('steps')}</span>${st ? `<b dir="ltr">${fmtK(st)}<small> / ${fmtK(g.steps)}</small></b>` : `<b class="cta">${T('stepsLog')}</b>`}${pbar('s', g.steps ? st / g.steps : 0, 8)}</button>` : '',
    ].filter(Boolean);
    return `<div class="tiles" style="--cols:${tilesHtml.length + 1 === 4 ? 2 : tilesHtml.length + 1}">
      ${tilesHtml.join('')}
      <button type="button" class="tile t-wt" id="weight-tile" data-act="openWeight">${spr('scale')}<span class="tl">${T('weight')}</span>${wt ? `<b dir="ltr">${fmt(wt, 1)}<small> kg</small></b><span class="tsub">${T('today')}</span>` : last ? `<b dir="ltr" class="dim">${fmt(last[1], 1)}<small> kg</small></b><span class="tsub">${T('weightAdd')}</span>` : `<b class="cta">${T('weightAdd')}</b>`}</button>
    </div>`;
  }
  function mealsSection(k) {
    const log = dayGet(k).log.slice().sort((a, b) => a.t - b.t);
    const groups = TYPES.map(ty => [ty, log.filter(e => e.type === ty)]).filter(x => x[1].length);
    return `<section class="meals" aria-labelledby="meals-h"><div class="sec-h"><h2 id="meals-h">${T('meals')}</h2>${log.length ? `<span class="count" dir="ltr">${log.length}</span>` : ''}</div>
      ${log.length ? groups.map(([ty, list]) => groupCard(ty, list)).join('') : `<div class="card empty"><div class="cat-box">${spr('plate', 'plate-spr', PLATE_PAL)}</div><p>${T('noMeals')}</p><button type="button" class="btn primary" data-act="openAdd">${spr('plus')}<span>${T('addMeal')}</span></button></div>`}
    </section>`;
  }
  function groupCard(ty, list) {
    const lim = UI.expanded ? list.length : 4, tot = sum4(list.map(entryTotal));
    return `<article class="card grp" id="grp-${ty}"><header class="grp-h">${typeSpr(ty)}<h3>${T('type_' + ty)}</h3><b class="grp-k" dir="ltr">${fmt(tot.k)} kcal</b></header>
      ${list.slice(0, lim).map(entryRow).join('')}
      ${list.length > lim ? `<button type="button" class="more" data-act="expand">${T('moreN', { n: list.length - lim })}</button>` : ''}</article>`;
  }
  function qtyText(e) {
    if (e.kind === 'meal' && e.qty !== 1) return qtyUnit(e.qty, 'serving');
    if (e.kind === 'food') return qtyUnit(e.qty, e.unit);
    return '';
  }
  function entryRow(e) {
    const q = qtyText(e), n = entryTotal(e);
    return `<button type="button" class="ent" data-act="editEntry" data-id="${esc(e.id)}">${thumb(entryPhoto(e), e.type)}
      <span class="ent-b"><span class="ent-n">${esc(e.name || t('quickDefault'))}</span><span class="ent-t">${esc(fmtTime(e.t))}${q ? `<span>${esc(q)}</span>` : ''}</span></span>
      <b class="ent-k" dir="ltr">${fmt(n.k)}</b>${mbadges(n)}</button>`;
  }

  /* ================= Water, workouts ================= */
  function weekBars(m) {
    const days = weekDays(weekStart(UI.date)), g = m === 'w' ? goals().water : m === 's' ? goals().steps : 0, val = m === 'w' ? waterOf : m === 's' ? stepsOf : burnedOf;
    const vals = days.map(val), max = Math.max(g * 1.15, ...vals, 1), tk = todayKey();
    const st = streak(k => m === 'x' ? workoutsOf(k).length > 0 : g > 0 && val(k) >= g);
    const streakKey = { w: ['streak', 'noStreakW'], x: ['streakX', 'noStreakX'], s: ['streakS', 'noStreakS'] }[m];
    return `<h2 class="ch">${m === 's' ? `${spr('shoe', 'spr c-s')}${T('stepsWeek')}` : T('thisWeek')}</h2>
      <div class="wb">${days.map((k, i) => `<div class="wb-c${k === UI.date ? ' sel' : ''}"><span class="wb-v" dir="ltr">${vals[i] ? (m === 'w' ? fmtL(vals[i]) : m === 's' ? fmtKs(vals[i]) : fmtK(vals[i])) : ''}</span>
        <span class="wb-bar">${g ? `<i class="wb-g" style="bottom:${(g / max * 100).toFixed(1)}%"></i>` : ''}<i class="wb-f b-${m}${k > tk ? ' fut' : ''}" style="height:${(vals[i] / max * 100).toFixed(1)}%"></i></span>
        <span class="wb-d">${esc(wdShort(k))}</span></div>`).join('')}</div>
      <p class="fine">${st >= 2 ? T(streakKey[0], { days: tn('days', st) }) : T(streakKey[1])}</p>`;
  }
  function viewWater() {
    const k = UI.date, v = waterOf(k), g = goals().water, pct = g > 0 ? v / g : 0;
    const list = dayGet(k).water.slice().sort((a, b) => b.t - a.t);
    return `${topbar(dateNav())}
      <section class="card hero hero-w"><div class="hero-top">${glassPic(pct)}<div class="hero-b"><span class="hero-l">${T('water')}</span>
        <p class="hero-n" id="water-n"><span dir="ltr"><b>${fmt(v)}</b><span>/ ${fmt(g)} ml</span></span></p>
        <p class="hero-s">${pct >= 1 ? T('waterDone') : T('waterLeft', { n: fmt(Math.max(0, g - v)) })}</p></div></div>${pbar('w', pct, 16)}</section>
      <section class="card"><h2 class="ch">${T('addWater')}</h2>
        <div class="qgrid">${WATER_SIZES.map(([ml, ic]) => `<button type="button" class="qbtn" data-act="addWater" data-ml="${ml}">${spr(ic)}<b dir="ltr">+${ml}</b></button>`).join('')}</div>
        <form class="row-form" data-submit="customWater" novalidate><label class="field grow"><span>${T('customAmount')}</span><span class="input-unit"><input id="w-custom" name="ml" inputmode="numeric" autocomplete="off" placeholder="200"><em>ml</em></span></label><button type="submit" class="btn primary">${T('add')}</button></form></section>
      <section class="card"><h2 class="ch">${T('dayLog')}</h2>${list.length ? `<ul class="wlog">${list.map(w => `<li>${spr('drop')}<b dir="ltr">${fmt(w.ml)} ml</b><span class="muted">${esc(fmtTime(w.t))}</span><button type="button" class="icon-btn sm" data-act="delWater" data-id="${esc(w.id)}" aria-label="${T('delete')}">${spr('x')}</button></li>`).join('')}</ul>` : `<p class="hint">${T('noWater')}</p>`}</section>
      <section class="card">${weekBars('w')}</section>`;
  }
  // The type of the latest workout picks the chip, so someone who lifts lands on Weights.
  function lastWorkoutType() {
    let best = null;
    for (const k of Object.keys(S.days)) for (const w of workoutsOf(k)) if (!best || k > best.k || (k === best.k && w.t > best.t)) best = { k, t: w.t, type: w.type };
    return best && WTYPES.includes(best.type) ? best.type : null;
  }
  const gymTitle = w => (w.day ? t('gymDayTitle', { day: t('day_' + w.day) }) : t('wtype_gym'));
  // The split day for a new session: the one you tapped, or else the next one after everything logged so far
  // (up to and including this moment, so a session saved a millisecond ago counts).
  const quickDay = k => {
    if (UI.wkDay !== undefined) return UI.wkDay;
    const ts = nowFor(k);
    return nextSplitDay(gymHistory().filter(h => h.k < k || (h.k === k && (h.w.t || 0) <= ts)));
  };
  function viewWorkout() {
    const k = UI.date, list = workoutsOf(k).slice().sort((a, b) => b.t - a.t);
    const burned = burnedOf(k), mins = list.reduce((a, w) => a + (+w.mins || 0), 0);
    const ty = UI.wkType || lastWorkoutType() || 'walk';
    const wkLabel = w => (w.type === 'other' && w.name ? w.name : t('wtype_' + w.type));
    const del = w => `<button type="button" class="icon-btn sm" data-act="delWorkout" data-id="${esc(w.id)}" aria-label="${T('delete')}">${spr('x')}</button>`;
    const row = w => {
      if (w.type !== 'gym') return `<li>${spr(WICON[w.type])}<b dir="ltr">${fmt(w.kcal)} kcal</b><span class="muted">${esc(wkLabel(w))}${w.mins ? `${esc(t('sep'))}${esc(qtyUnit(w.mins, 'min'))}` : ''}</span>${del(w)}</li>`;
      const n = (w.ex || []).length, sets = gymSets(w);
      const meta = [n ? tn('n_ex', n) : '', sets ? tn('n_set', sets) : '', w.mins ? qtyUnit(w.mins, 'min') : ''].filter(Boolean).join(t('sep'));
      return `<li class="gy"><button type="button" class="wk-open" data-act="openGym" data-id="${esc(w.id)}">${spr('dumbbell')}<span class="wk-b"><b>${esc(gymTitle(w))}</b>${meta ? `<small>${esc(meta)}</small>` : ''}</span>${w.kcal ? `<b class="wk-k" dir="ltr">${fmt(w.kcal)} kcal</b>` : ''}</button>${del(w)}</li>`;
    };
    // Weights the quick way is the same form as any activity, with the split day on top;
    // the detailed log (exercises, sets, weights) is one tap away and keeps what was typed here.
    const gym = ty === 'gym', day = gym ? quickDay(k) : null;
    const addBody = `${gym ? `<div class="field"><span>${T('splitDay')}</span><div class="chips grid4 gx-c" role="radiogroup" aria-label="${T('splitDay')}">${SPLIT.map(v => `<button type="button" class="chip${day === v ? ' on' : ''}" role="radio" aria-checked="${day === v}" data-act="wkDay" data-v="${v}">${T('day_' + v)}</button>`).join('')}</div></div>` : ''}
        <form class="row-form wrap" data-submit="addWorkout" novalidate>
          <label class="field grow"><span>${T('minutes')}</span><input id="wk-mins" inputmode="numeric" autocomplete="off" value="${esc(UI.wkMins)}" placeholder="${T('optional')}" data-in="wkMins"></label>
          <label class="field grow"><span>${T('kcalBurnedLabel')}</span><input id="wk-kcal" inputmode="numeric" autocomplete="off" value="${esc(UI.wkKcal)}" placeholder="0" data-in="wkKcal"></label>
          ${ty === 'other' ? `<label class="field grow"><span>${T('workoutName')}</span><input id="wk-name" maxlength="40" autocomplete="off" value="${esc(UI.wkName)}" placeholder="${T('optional')}" data-in="wkName"></label>` : ''}
          <button type="submit" class="btn primary wide">${spr('plus')}<span>${T('add')}</span></button></form>
        ${gym ? `<button type="button" class="btn wide" id="gym-start" data-act="openGym">${spr('list')}<span>${T('gymDetail')}</span></button><p class="fine">${T('gymQuickNote')}</p>` : `<p class="fine">${T('workoutNote')}</p>`}`;
    const tr = track();
    const hero = tr.workouts ? `<section class="card hero hero-x"><span class="hero-l">${spr('dumbbell')}${T('workout')}</span>
        <p class="hero-n"><span dir="ltr"><b id="workout-n">${fmt(burned)}</b><span> kcal</span></span></p>
        <div class="stats3"><div><b dir="ltr">${fmt(mins)}</b><span>${T('minutes')}</span></div><div><b dir="ltr">${list.length}</b><span>${T('sessionsLabel')}</span></div><div><b dir="ltr">${fmt(dayTotals(k).k)}</b><span>${T('eatenToday')}</span></div></div></section>` : '';
    return `${topbar(dateNav())}${hero}
      ${tr.steps ? stepsCard(k) : ''}
      ${tr.watch ? balanceCard(k) : ''}
      ${tr.workouts ? `<section class="card"><h2 class="ch">${T('addWorkout')}</h2>
        ${seg('wType', WTYPES.map(v => [v, T('wtype_' + v), WICON[v]]), ty, 'tabs5')}${addBody}</section>
      <section class="card"><h2 class="ch">${T('dayLog')}</h2>${list.length ? `<ul class="wlog wk">${list.map(row).join('')}</ul>` : `<p class="hint">${T('noWorkouts')}</p>`}</section>` : ''}
      ${tr.watch ? weekBalanceCard() : ''}${tr.workouts ? weekSetsCard() : ''}
      ${tr.workouts ? `<section class="card">${weekBars('x')}</section>` : ''}
      ${tr.steps ? `<section class="card" id="steps-week">${weekBars('s')}</section>` : ''}
      <p class="fine center act-more"><button type="button" class="btn link" data-act="openTrackSettings">${T('trackManage')}</button></p>`;
  }
  // Steps for the day: progress toward the goal, typed in from a watch or the phone's health app.
  function stepsCard(k) {
    const g = goals().steps, v = stepsOf(k), pct = g > 0 ? v / g : 0, inVal = UI.stepsIn && UI.stepsIn.k === k ? UI.stepsIn.v : (v ? String(v) : '');
    return `<section class="card hero hero-st" id="steps-card"><span class="hero-l">${spr('shoe')}${T('steps')}</span>
        <p class="hero-n"><span dir="ltr"><b id="steps-n">${fmt(v)}</b><span> / ${fmt(g)}</span></span></p>
        ${pbar('s', pct, 16)}
        <p class="hero-s" id="steps-left">${!v ? T('stepsNone') : pct >= 1 ? T('stepsDone') : T('stepsLeft', { n: fmt(Math.max(0, g - v)) })}</p>
        <form class="row-form" data-submit="setSteps" novalidate><label class="field grow"><span>${T('stepsToday')}</span><input id="steps-in" inputmode="numeric" autocomplete="off" value="${esc(inVal)}" placeholder="0" data-in="stepsIn"></label>
          <button type="submit" class="btn primary">${T('save')}</button></form>
        <div class="btn-row"><button type="button" class="btn sm" id="steps-goal-btn" data-act="openStepsGoal">${spr('sliders')}<span>${T('stepsGoalEdit')}</span></button></div>
        <p class="fine">${T('stepsNote')}</p></section>`;
  }
  function openStepsGoal() {
    const cur = goals().steps;
    openSheet(() => `<form data-submit="saveStepsGoal" novalidate><div class="sh-head"><h2>${T('stepsGoal')}</h2>${closeBtn()}</div>
      <div class="chips wrap" role="group" aria-label="${T('stepsGoal')}">${[6000, 8000, 10000, 12000].map(n => `<button type="button" class="chip${n === cur ? ' on' : ''}" data-act="stepsPreset" data-v="${n}" dir="ltr">${fmt(n)}</button>`).join('')}</div>
      <label class="field"><span>${T('stepsGoal')}</span><input id="steps-goal" inputmode="numeric" autocomplete="off" value="${cur}"></label>
      <p class="err" id="steps-goal-err" role="alert"></p><p class="fine">${T('stepsGoalHint')}</p>
      <div class="sh-actions"><button type="submit" class="btn primary grow">${T('save')}</button></div></form>`, { kind: 'stepsGoal', cls: 'small', onMount: l => l.querySelector('#steps-goal').focus() });
  }
  // "Deficit" or "Surplus"; today it's "so far", since the day's eating isn't over.
  const balWord = (bal, k) => T((bal >= 0 ? 'deficit' : 'surplus') + (k === todayKey() ? 'SoFar' : 'Word'));
  // Today's deficit: the watch total, minus what you ate.
  function balanceCard(k) {
    const b = burnOf(k), bal = balanceOf(k), v = UI.burnIn && UI.burnIn.k === k ? UI.burnIn.v : (b ? String(b) : '');
    const eq = b ? `<dl class="bal">
        <div><dt>${T('balBurn')}</dt><dd dir="ltr">${fmt(b)}</dd></div>
        <div><dt>${T('balEaten')}</dt><dd dir="ltr">− ${fmt(dayTotals(k).k)}</dd></div>
        <div class="bal-r${bal == null ? '' : bal >= 0 ? ' def' : ' sur'}"><dt>${bal == null ? T('deficitWord') : balWord(bal, k)}</dt><dd dir="ltr" id="bal-n">${bal == null ? '–' : fmt(Math.abs(bal))}</dd></div></dl>
      ${bal == null ? `<p class="hint">${T('balNeedFood')}</p>` : ''}` : '';
    return `<section class="card" id="bal-card"><h2 class="ch">${T('balTitle')}</h2>
      <form class="row-form" data-submit="setBurn" novalidate><label class="field grow"><span>${T('watchTotal')}</span><span class="input-unit"><input id="burn-in" inputmode="numeric" autocomplete="off" value="${esc(v)}" placeholder="0" data-in="burnIn"><em>kcal</em></span></label>
        <button type="submit" class="btn primary">${T('save')}</button></form>
      ${eq}<p class="fine">${T('watchNote')}</p></section>`;
  }
  // The week's running deficit, and each day's: bars rise for a deficit and drop for a surplus, from one zero line.
  function weekBalanceCard() {
    const days = weekDays(weekStart(UI.date)), tk = todayKey();
    if (!days.some(burnOf)) return '';
    const sum = balanceOver(days), vals = days.map(k => (k <= tk ? balanceOf(k) : null)), have = vals.filter(v => v != null);
    const pos = Math.max(0, ...have), neg = Math.max(0, ...have.map(v => -v)), range = pos + neg || 1, z = neg / range * 100;
    const word = v => t(v >= 0 ? 'deficitWord' : 'surplusWord');
    return `<section class="card" id="week-bal"><h2 class="ch">${T('balWeekTitle')}</h2><p class="ci-range">${esc(periodLabel('week', UI.date))}</p>
      ${sum.n ? `<p class="bal-big ${sum.total >= 0 ? 'def' : 'sur'}"><span>${esc(word(sum.total))}</span><b dir="ltr" id="week-bal-n">${fmt(Math.abs(sum.total))}</b><small>kcal</small></p>
        <p class="hero-s">${T('balWeekSub', { n: tn('days', sum.n), avg: fmt(Math.abs(sum.avg)) })}</p>` : `<p class="hint">${T('balWeekNone')}</p>`}
      ${have.length ? `<div class="dv">${days.map((k, i) => {
        const v = vals[i], h = v == null ? 0 : Math.abs(v) / range * 100, bottom = v == null || v >= 0 ? z : z - h;
        return `<div class="dv-c${k === UI.date ? ' sel' : ''}${v == null ? '' : v >= 0 ? ' def' : ' sur'}" title="${esc(fmtDate(k, true))}${v != null ? `: ${esc(word(v))} ${fmt(Math.abs(v))}` : ''}">
          <span class="dv-v" dir="ltr">${v != null ? (v < 0 ? '−' : '') + fmtK(Math.abs(v)) : ''}</span>
          <span class="dv-a"><i class="dv-z" style="bottom:${z.toFixed(1)}%"></i>${v != null ? `<i class="dv-b" style="bottom:${bottom.toFixed(1)}%;height:${h.toFixed(1)}%"></i>` : ''}</span>
          <span class="dv-d">${esc(wdShort(k))}</span></div>`;
      }).join('')}</div>
      <p class="legend-line dv-key"><i class="k-def"></i>${T('deficitWord')}<i class="k-sur"></i>${T('surplusWord')}</p>` : ''}
      ${sum.n && sum.total > 0 ? `<p class="fine">${T('fatEq', { kg: fmt(sum.total / 7700, 2) })}</p>` : ''}</section>`;
  }
  // Sets per muscle this week: a bar for each muscle, how many sessions trained it, and its parts.
  function weekSetsCard() {
    const vol = muscleVolume(weekDays(weekStart(UI.date))), groups = Object.keys(MUSCLES);
    if (!groups.some(g => vol[g].sets)) return '';
    const max = Math.max(...groups.map(g => vol[g].sets), 1);
    return `<section class="card" id="week-sets"><h2 class="ch">${T('setsTitle')}</h2><p class="ci-range">${esc(periodLabel('week', UI.date))}</p>
      <div class="mvs">${groups.map(g => {
        const v = vol[g], parts = MUSCLES[g].length > 1 ? MUSCLES[g].filter(p => v.parts[p]).map(p => `${partLabel(g, p)} ${fmt(v.parts[p])}`).join(t('sep')) : '';
        return `<div class="mv${v.sets ? '' : ' none'}" id="mv-${g}"><span class="mv-l">${T('mg_' + g)}</span>${pbar('x', v.sets / max, 12)}<b class="mv-n" dir="ltr">${fmt(v.sets)}</b>
          ${v.sets ? `<small class="mv-s"><span class="tag">${esc(tn('n_times', v.sessions))}</span>${parts ? `<span>${esc(parts)}</span>` : ''}</small>` : ''}</div>`;
      }).join('')}</div>
      <p class="fine">${T('setsNote')}</p></section>`;
  }

  /* ================= Reports ================= */
  let CHARTS = {}, readouts = {};
  function niceStep(raw) { return [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000].find(s => s >= raw) || 100000; }
  function colChart(id, pts, goal, m, fmtV) {
    const max = Math.max(goal ? goal * 1.15 : 0, ...pts.map(p => p.v || 0), 1);
    const step = niceStep(max / 3), top = Math.ceil(max / step) * step, ticks = [];
    for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
    const n = pts.length, sel = readouts[id] != null && readouts[id] < n ? readouts[id] : pts.map(p => p.v > 0).lastIndexOf(true);
    CHARTS[id] = { pts, fmtV };
    return `<p class="readout" id="ro-${id}" aria-live="polite">${readoutHTML(pts[sel], fmtV)}</p>
      <div class="cw"><div class="ya" aria-hidden="true">${ticks.map(v => `<span style="bottom:${(v / top * 100).toFixed(2)}%">${top >= 10000 ? (v ? fmt(v / 1000, 1) + 'k' : '0') : fmtV(v, true)}</span>`).join('')}</div>
        <div class="cols${n > 14 ? ' dense' : ''}" style="--n:${n}">${ticks.map(v => `<span class="gl" style="bottom:${(v / top * 100).toFixed(2)}%"></span>`).join('')}
          ${goal ? `<span class="goal" style="bottom:${(goal / top * 100).toFixed(2)}%"></span>` : ''}
          ${pts.map((p, i) => `<button type="button" class="col${i === sel ? ' sel' : ''}" data-act="selCol" data-c="${id}" data-i="${i}" aria-label="${esc(p.title)}: ${p.v ? esc(fmtV(p.v)) : '–'}"><span class="cb b-${m}" style="height:${((p.v || 0) / top * 100).toFixed(2)}%"></span></button>`).join('')}</div></div>
      <div class="xa" style="--n:${n}" aria-hidden="true">${pts.map(p => `<span>${esc(p.x)}</span>`).join('')}</div>`;
  }
  const readoutHTML = (p, fmtV) => (p ? `${esc(p.title)}: <b dir="ltr">${p.v ? esc(fmtV(p.v)) : '–'}</b>` : '');
  function seriesFor(mode, days, valFn) {
    if (mode !== 'year') {
      const n = days.length;
      return days.map((k, i) => ({ v: valFn(k), title: fmtDate(k, true), x: n <= 7 ? wdShort(k) : ((i % 5 === 0 || i === n - 1) ? String(parseKey(k).getDate()) : '') }));
    }
    const y = parseKey(days[0]).getFullYear(), tk = todayKey();
    return Array.from({ length: 12 }, (_, m) => {
      const ks = days.filter(k => parseKey(k).getMonth() === m && k <= tk), vs = ks.map(valFn).filter(v => v > 0);
      return { v: vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0, title: monthName(y, m), x: lang() === 'ar' ? String(m + 1) : dtf({ month: 'narrow' }).format(new Date(y, m, 1)) };
    });
  }
  function lineChart(id, pts, opts) { CHARTS[id] = { line: true, pts, opts }; return `<div class="fig"><svg id="${id}" role="img" aria-label="${esc(opts.label)}"></svg></div>`; }
  function drawLine(id) {
    const s = document.getElementById(id), c = CHARTS[id];
    if (!s || !c) return;
    const W = s.clientWidth, H = s.clientHeight; if (!W || !H) return;
    const pts = c.pts, o = c.opts, rtl = isRTL();
    const xs = pts.map(p => p.x), x0 = Math.min(...xs), x1 = Math.max(...xs) > x0 ? Math.max(...xs) : x0 + 1;
    let y0 = o.min != null ? o.min : Math.floor(Math.min(...pts.map(p => p.y)) - 1), y1 = o.max != null ? o.max : Math.ceil(Math.max(...pts.map(p => p.y)) + 1);
    if (y1 - y0 < 2) { y0 -= 1; y1 += 1; }
    const padS = 38, padE = 12, padT = 12, padB = 24, dir = rtl ? 'rtl' : 'ltr';
    const X = v => { const px = padS + (v - x0) / (x1 - x0) * (W - padS - padE); return Math.round(rtl ? W - px : px); };
    const Y = v => Math.round(padT + (1 - (v - y0) / (y1 - y0)) * (H - padT - padB));
    const ticks = [y0, Math.round((y0 + y1) / 2), y1].filter((v, i, a) => a.indexOf(v) === i);
    const path = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x)},${Y(p.y)}`).join('');
    s.innerHTML = `${ticks.map(v => `<line class="lg" x1="${rtl ? 0 : padS}" x2="${rtl ? W - padS : W}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${rtl ? W - 2 : 2}" y="${Y(v) + 5}" text-anchor="start" direction="${dir}">${fmt(v, 1)}</text>`).join('')}
      <path class="ll l-${o.m}" d="${path}"/>${pts.map(p => `<rect class="ld l-${o.m}" x="${X(p.x) - 4}" y="${Y(p.y) - 4}" width="8" height="8"><title>${esc(p.t)}: ${fmt(p.y, 1)}</title></rect>`).join('')}
      <text x="${X(x0)}" y="${H - 4}" text-anchor="start" direction="${dir}">${esc(pts[0].lab)}</text>${pts.length > 1 ? `<text x="${X(x1)}" y="${H - 4}" text-anchor="end" direction="${dir}">${esc(pts[pts.length - 1].lab)}</text>` : ''}`;
  }
  function kpi(label, val, sub, m) { return `<div class="kpi k-${m}"><span class="kpi-l">${label}</span><b class="kpi-v" dir="ltr">${val}</b>${sub ? `<span class="kpi-s">${sub}</span>` : ''}</div>`; }
  function ciCard(ws, c, compact) {
    const sub = [['eat', 'ciEat'], ['train', 'ciTrain'], ['sleep', 'ciSleep']].filter(([k]) => c[k]).map(([k, l]) => `${t(l)} ${c[k]}/5`).join(t('sep'));
    return `<button type="button" class="ciw" data-act="openCi" data-ws="${ws}"><span class="ciw-r" dir="ltr">${c.r || '–'}<small>/10</small></span>
      <span class="ciw-b"><b>${esc(fmtRange(ws, addDays(ws, 6)))}</b>${sub ? `<span>${esc(sub)}</span>` : ''}${c.note && !compact ? `<span class="ciw-note">${esc(c.note)}</span>` : ''}</span></button>`;
  }
  const wChange = (a, b) => (a != null && b != null ? `${b - a > 0 ? '+' : b - a < 0 ? '−' : ''}${fmt(Math.abs(b - a), 1)} kg` : '');
  function weightSeries(mode, days) {
    if (mode !== 'year') return days.filter(weightOf).map(k => ({ x: parseKey(k).getTime(), y: weightOf(k), t: fmtDate(k), lab: fmtDate(k) }));
    const y = parseKey(days[0]).getFullYear();
    return Array.from({ length: 12 }, (_, m) => { const ks = days.filter(k => parseKey(k).getMonth() === m && weightOf(k)); return ks.length ? { x: m, y: ks.reduce((a, k) => a + weightOf(k), 0) / ks.length, t: monthName(y, m), lab: monthName(y, m) } : null; }).filter(Boolean);
  }
  function viewReports() {
    CHARTS = {};
    const d = UI.dash, days = periodDays(d.mode, d.anchor), st = stats(days), g = goals(), tk = todayKey();
    const cis = checkins(d.mode, days), rated = cis.filter(([, c]) => c.r > 0);
    const avgR = rated.length ? rated.reduce((a, [, c]) => a + c.r, 0) / rated.length : null;
    const title = st.avg ? t('dashTitle', { avg: fmt(st.avg.k), pct: fmt(g.k ? st.avg.k / g.k * 100 : 0) }) : t('dashEmpty');
    const ws = weekStart(d.anchor), wc = S.weeks[ws], wPts = weightSeries(d.mode, days);
    let ciBlock;
    if (d.mode === 'week') {
      ciBlock = wc && wc.r ? ciCard(ws, wc) : `<div class="ci-empty"><p>${T(ws > tk ? 'ciFuture' : 'ciEmpty')}</p>${ws > tk ? '' : `<button type="button" class="btn primary" data-act="openCi" data-ws="${ws}">${spr('star')}<span>${T('rateWeek')}</span></button>`}</div>`;
    } else {
      const rPts = rated.map(([s, c]) => ({ x: parseKey(s).getTime(), y: c.r, t: fmtRange(s, addDays(s, 6)), lab: fmtDate(s) }));
      ciBlock = `${rPts.length > 1 ? lineChart('lc-r', rPts, { min: 0, max: 10, m: 'r', label: t('ratingTrend') }) : ''}
        ${cis.length ? `<div class="cilist">${cis.slice().reverse().map(([s, c]) => ciCard(s, c, d.mode === 'year')).join('')}</div>` : `<p class="hint">${T('noCheckins')}</p>`}`;
    }
    const macroRows = MACROS.map(m => { const v = st.avg ? st.avg[m] : 0; return `<div class="mrow m-${m}"><span class="mlbl"><i>${T('l' + m)}</i>${T(MNAME[m])}</span>${pbar(m, g[m] ? v / g[m] : 0)}<span class="mval" dir="ltr"><b>${st.avg ? fmt(v) : '–'}</b>/${fmt(g[m])}g</span></div>`; }).join('');
    return `${topbar(PREVIEW ? '' : `<button type="button" class="btn sm" id="print-btn" data-act="print">${spr('print')}<span>${T('print')}</span></button>`)}
      <div class="page"><h1 class="pt">${esc(title)}</h1>
      ${seg('dmode', [['week', t('weekly')], ['month', t('monthly')], ['year', t('yearly')]], d.mode, 'big')}
      <div class="pnav"><button type="button" class="icon-btn" data-act="period" data-d="-1" aria-label="${T('prevPeriod')}">${spr('chevStart')}</button><b id="period-label">${esc(periodLabel(d.mode, d.anchor))}</b><button type="button" class="icon-btn" data-act="period" data-d="1" aria-label="${T('nextPeriod')}">${spr('chevEnd')}</button></div>
      <div class="kpis">
        ${kpi(T('avgCalories'), st.avg ? fmt(st.avg.k) : '–', st.avg && g.k ? T('pctGoal', { n: fmt(st.avg.k / g.k * 100) }) : T('kcalPerDay'), 'k')}
        ${kpi(T('avgProtein'), st.avg ? fmt(st.avg.p) + 'g' : '–', T('goalIs', { n: fmt(g.p) + 'g' }), 'p')}
        ${kpi(T('avgWater'), st.water != null ? fmtL(st.water) + ' L' : '–', hitLine(st.waterHit), 'w')}
        ${kpi(T('avgBurned'), st.burned != null ? fmt(st.burned) + ' kcal' : '–', T('totalBurned', { n: fmtK(st.burnedTotal) }), 'x')}
        ${kpi(T('avgWatch'), st.watch != null ? fmt(st.watch) + ' kcal' : '–', st.watch != null ? T('watchDays', { n: tn('days', st.watchDays) }) : T('watchNone'), 'k')}
        ${kpi(T(st.bal.total < 0 ? 'balTotalSur' : 'balTotalDef'), st.bal.n ? fmt(Math.abs(st.bal.total)) + ' kcal' : '–', st.bal.n ? T('balAvg', { n: fmt(Math.abs(st.bal.avg)), d: tn('days', st.bal.n) }) : T('watchNone'), st.bal.total < 0 ? 'sur' : 'def')}
        ${kpi(T('weight'), st.wLast != null ? fmt(st.wLast, 1) + ' kg' : '–', st.wDays.length > 1 ? esc(wChange(st.wFirst, st.wLast)) : st.wDays.length ? esc(fmtDate(st.wDays[0])) : T('noWeightShort'), 'wt')}
        ${kpi(T(d.mode === 'week' ? 'weekRating' : 'avgRating'), avgR != null ? fmt(avgR, 1) + '/10' : '–', esc(tn('ratings', rated.length)), 'r')}
        ${track().steps || st.stepsDays ? kpi(T('avgSteps'), st.steps != null ? fmt(st.steps) : '–', st.stepsHit ? T('stepsHitDays', { days: tn('days', st.stepsHit) }) : T('goalIs', { n: fmt(g.steps) }), 's') : ''}
      </div>
      <section class="card"><h2 class="ch">${T(d.mode === 'year' ? 'calByMonth' : 'calByDay')}</h2><p class="legend-line"><i class="goal-key"></i>${T('goalLine', { n: fmt(g.k) })}<span class="sep-dot"></span>${T('loggedOf', { a: st.logged.length, b: st.past.length || days.length })}</p>${colChart('cal', seriesFor(d.mode, days, k => dayTotals(k).k), g.k, 'k', (v, ax) => fmt(v) + (ax ? '' : ' kcal'))}</section>
      <section class="card"><h2 class="ch">${T('avgMacros')}</h2><div class="mrows">${macroRows}</div></section>
      <div class="two">
        <section class="card"><h2 class="ch">${spr('drop', 'spr c-w')}${T('water')}</h2>${colChart('wat', seriesFor(d.mode, days, waterOf), g.water, 'w', (v, ax) => fmtL(v) + (ax ? '' : ' L'))}</section>
        <section class="card"><h2 class="ch">${spr('dumbbell', 'spr c-x')}${T('workout')}</h2>${colChart('brn', seriesFor(d.mode, days, burnedOf), 0, 'x', v => fmtK(v))}</section>
      </div>
      ${track().steps || st.stepsDays ? `<section class="card" id="steps-chart"><h2 class="ch">${spr('shoe', 'spr c-s')}${T('steps')}</h2>${colChart('stp', seriesFor(d.mode, days, stepsOf), g.steps, 's', v => fmtK(v))}</section>` : ''}
      <section class="card"><h2 class="ch">${spr('scale', 'spr c-wt')}${T('weightTrend')}</h2>${wPts.length > 1 ? lineChart('lc-w', wPts, { m: 'wt', label: t('weightTrend') }) : `<p class="hint">${T('weightNeedTwo')}</p>`}</section>
      <section class="card"><h2 class="ch">${spr('star', 'spr c-r')}${T(d.mode === 'week' ? 'weekRating' : 'checkins')}</h2>${ciBlock}</section></div>`;
  }

  /* ================= Settings & onboarding ================= */
  function goalsForm() {
    const g = S.goals, auto = S.settings.autoKcal;
    const inp = (k, unit) => `<label class="field"><span class="flbl${k !== 'k' ? ' m-' + k : ''}">${k !== 'k' ? `<i>${T('l' + k)}</i>` : ''}${T(MNAME[k])}</span><span class="input-unit"><input id="goal-${k}" inputmode="decimal" autocomplete="off" value="${k === 'k' && auto ? fmtIn(goals().k) : fmtIn(g[k])}" data-in="goal" data-k="${k}"${k === 'k' && auto ? ' readonly' : ''}><em>${unit}</em></span></label>`;
    return `<div class="g4">${inp('p', 'g')}${inp('f', 'g')}${inp('c', 'g')}${inp('k', 'kcal')}</div>
      <label class="check"><input type="checkbox" id="auto-kcal" data-ch="autoKcal"${auto ? ' checked' : ''}><span>${T('autoKcal')}</span></label>`;
  }
  function weekForm() {
    const ws = S.settings.weekStart;
    return `<label class="field"><span>${T('weekStartLabel')}</span><span class="selw"><select id="week-start" data-ch="weekStart">${[0, 1, 2, 3, 4, 5, 6].map(n => `<option value="${n}"${n === ws ? ' selected' : ''}>${esc(dayName(n))}</option>`).join('')}</select></span></label>
      <div class="field"><span>${T('restDays')}</span><div class="chips wrap">${[0, 1, 2, 3, 4, 5, 6].map(i => (i + ws) % 7).map(n => `<button type="button" class="chip${S.settings.restDays.includes(n) ? ' on' : ''}" aria-pressed="${S.settings.restDays.includes(n)}" data-act="restDay" data-v="${n}">${esc(dayName(n))}</button>`).join('')}</div></div>
      <p class="fine" id="week-hint">${T('weekHint', { a: dayName(ws), b: dayName((ws + 6) % 7) })}</p>`;
  }
  function aiForm() {
    if (PREVIEW) return `<p class="fine">${T('aiPreviewNote')}</p>`;
    const a = S.settings.ai;
    return `<p class="fine">${T('aiBody')}</p>
      ${seg('aiProv', [['none', t('aiNone')], ['anthropic', 'Claude'], ['openai', t('aiOpenAI')]], a.provider, 'full')}
      ${a.provider === 'none' ? '' : `<div class="g1">
        ${a.provider === 'openai' ? `<label class="field"><span>${T('aiBase')}</span><input id="ai-base" dir="ltr" inputmode="url" autocomplete="off" spellcheck="false" value="${esc(a.base)}" placeholder="https://api.openai.com/v1" data-in="aiSet" data-k="base"></label>` : ''}
        <label class="field"><span>${T('aiKey')}${a.provider === 'openai' ? ` <small>(${T('optional')})</small>` : ''}</span><input id="ai-key" type="password" dir="ltr" autocomplete="off" spellcheck="false" value="${esc(a.key)}" data-in="aiSet" data-k="key"></label>
        <label class="field"><span>${T('aiModel')}</span><input id="ai-model" dir="ltr" autocomplete="off" spellcheck="false" value="${esc(a.model)}" placeholder="${a.provider === 'anthropic' ? AI_MODEL : 'gpt-…'}" data-in="aiSet" data-k="model"></label></div>
        <p class="fine">${T('aiKeyNote')}</p>`}`;
  }
  // The three tracking choices, each on its own; used by the setup step and by Settings.
  function trackForm(where) {
    const tr = track(), row = (k, ic) => `<label class="tgl${tr[k] ? ' on' : ''}" id="tg-${k}-${where}">${spr(ic)}<span class="tgl-b"><b>${T('track_' + k)}</b><small>${T('track_' + k + 'Sub')}</small></span>
      <input type="checkbox" class="sw" data-ch="track" data-k="${k}"${tr[k] ? ' checked' : ''}></label>`;
    const rm = S.settings.remind;
    const remind = `<label class="tgl${rm.on ? ' on' : ''}" id="tg-remind-${where}">${spr('zz')}<span class="tgl-b"><b>${T('track_remind')}</b><small>${T('track_remindSub')}</small></span>
      <input type="checkbox" class="sw" data-ch="remind"${rm.on ? ' checked' : ''}></label>`;
    return `<div class="tgls">${row('workouts', 'dumbbell')}${row('watch', 'bolt')}${row('steps', 'shoe')}${remind}</div>
      ${rm.on ? `<label class="field"><span>${T('remindTime')}</span><input type="time" id="remind-time-${where}" dir="ltr" value="${esc(rm.time)}" data-ch="remindTime"></label>
        <p class="fine" id="remind-note-${where}">${T('remindNote')}${remindPerm() ? ' ' + T(remindPerm()) : ''}</p>` : ''}
      ${tr.steps ? `<label class="field"><span>${T('stepsGoal')}</span><span class="input-unit"><input id="goal-steps-${where}" inputmode="numeric" autocomplete="off" value="${goals().steps}" data-in="stepsGoal"><em>${T('stepsUnit')}</em></span></label>` : ''}
      ${tr.watch || tr.steps ? `<div class="dev-note" id="dev-note-${where}"><b>${T('deviceTitle')}</b><p>${T('deviceBody')}</p><p>${T('deviceHow')}</p></div>` : ''}`;
  }
  // Step 2 of the first setup: what to follow. Skippable, and changeable later in Settings.
  function viewTrackSetup() {
    return `<main class="onboard track-setup"><div class="ob-head"><div class="brand">${wordmark('wm-hero')}${betaTag()}</div>${seg('lang', Object.keys(I18N).map(k => [k, I18N[k].label]), lang())}</div>
      <p class="ob-step" aria-label="${T('setupStepOf', { a: 2, b: 2 })}"><span class="on"></span><span class="on"></span>${T('setupStepOf', { a: 2, b: 2 })}</p>
      <h1 class="ob-t">${T('trackQ')}</h1><p class="lede">${T('trackBody')}</p>
      <section class="card">${trackForm('setup')}</section>
      <div class="ob-acts"><button type="button" class="btn primary big" id="track-save" data-act="trackDone">${T('trackContinue')}</button>
        <button type="button" class="btn big" id="track-skip" data-act="trackSkip">${T('trackSkip')}</button>
        <button type="button" class="btn link" id="track-back" data-act="trackBack">${T('back')}</button></div>
      <p class="fine center">${T('trackLater')}</p></main>`;
  }
  /* ================= End of the day ================= */
  // A short walk through the day: what was logged, then steps, activity and the watch's total. Nothing is
  // written until "Save the day", and saving sets values (and adds a new activity once, by its id), so
  // opening it again never logs anything twice. Past midnight and before 4 am it reviews the day before.
  const eodDayKey = k => (k === todayKey() && new Date().getHours() < 4 ? addDays(k, -1) : k);
  const eodList = () => { const tr = track(); return ['sum', tr.steps && 'steps', tr.workouts && 'act', tr.watch && 'burn'].filter(Boolean); };
  const remindAt = k => { const [h, m] = S.settings.remind.time.split(':').map(Number), d = parseKey(k); d.setHours(h, m, 0, 0); return d.getTime(); };
  // Why a reminder can only show inside the app on this browser, if it can't notify.
  const remindPerm = () => (!('Notification' in window) ? 'remindNoSupport' : Notification.permission === 'denied' ? 'remindDenied' : '');
  function eodButton(k) {
    if (k > todayKey()) return '';
    const ek = eodDayKey(k), d = S.days[ek], done = d && d.eod;
    const due = !done && S.settings.remind.on && ek === todayKey() && Date.now() >= remindAt(ek);
    return `<button type="button" class="eod-btn${done ? ' done' : ''}${due ? ' due' : ''}" id="eod-btn" data-act="openEod">${spr(done ? 'check' : 'list')}
      <span class="eod-b"><b>${T('eodTitle')}</b><small>${done ? T('eodDoneAt', { time: fmtTime(done) }) : due ? T('eodDue') : T('eodSub')}</small></span>${spr('chevEnd', 'spr eod-chev')}</button>`;
  }
  function openEod(k) {
    k = eodDayKey(k || UI.date);
    const st = stepsOf(k), b = burnOf(k), ws = workoutsOf(k).map(w => Object.assign({}, w));
    UI.eod = { k, i: 0, list: eodList(), steps0: st ? String(st) : '', steps: st ? String(st) : '', burn0: b ? String(b) : '', burn: b ? String(b) : '',
      ws0: ws.map(w => Object.assign({}, w)), ws, del: [], ty: lastWorkoutType() || 'walk', mins: '', kcal: '', name: '', edit: null, err: '', saved: false };
    openSheet(renderEod, { kind: 'eod', cls: 'tall', onClose: () => { UI.eod = null; } });
  }
  function renderEod() {
    const e = UI.eod; if (!e) return '';
    const id = e.list[e.i], n = e.list.length, last = e.i === n - 1, of = T('setupStepOf', { a: e.i + 1, b: n });
    const body = { sum: eodSum, steps: eodStepsStep, act: eodAct, burn: eodBurn }[id](e);
    return `<div class="sh-head"><h2>${T('eodTitle')}</h2>${closeBtn()}</div>
      <p class="eod-date" id="eod-date">${esc(fmtDate(e.k, true))}</p>
      <p class="ob-step eod-prog" id="eod-prog" aria-label="${of}">${e.list.map((_, j) => `<span class="${j <= e.i ? 'on' : ''}"></span>`).join('')}${of}${esc(t('sep'))}${T('eodStep_' + id)}</p>
      <div class="eod-body" id="eod-s-${id}">${body}</div>
      <p class="err" id="eod-err" role="alert">${esc(e.err)}</p>
      <div class="sh-actions eod-acts">
        <button type="button" class="btn" id="eod-prev" data-act="eodPrev"${e.i ? '' : ' disabled'}>${T('eodPrev')}</button>
        ${id !== 'sum' ? `<button type="button" class="btn" id="eod-skip" data-act="eodSkip">${T('eodSkip')}</button>` : ''}
        ${last ? `<button type="button" class="btn primary grow" id="eod-save" data-act="eodSave">${T('eodSave')}</button>`
    : `<button type="button" class="btn primary grow" id="eod-next" data-act="eodNext">${T('eodNext')}</button>`}</div>`;
  }
  function eodSum(e) {
    const k = e.k, g = goals(), tot = dayTotals(k), meals = dayGet(k).log.length, w = waterOf(k), tr = track();
    const st = num(e.steps), b = num(e.burn), wk = e.ws.reduce((a, x) => a + (x.kcal || 0), 0);
    const rows = [
      ['food', 'plate', meals ? `<b dir="ltr">${fmt(tot.k)}</b> ${TH('eodOfGoal', { n: `<span dir="ltr">${fmt(g.k)} kcal</span>` })}` : T('eodNoFood'), meals > 0],
      ['water', 'drop', `<b dir="ltr">${fmtL1(w)}</b> ${TH('eodOfGoal', { n: `<span dir="ltr">${fmtL1(g.water)} L</span>` })}`, g.water > 0 && w >= g.water],
      tr.workouts && ['act', 'dumbbell', e.ws.length ? `${esc(tn('sessions', e.ws.length))}${wk ? `${esc(t('sep'))}<b dir="ltr">${fmt(wk)} kcal</b>` : ''}` : isRest(k) ? T('restDay') : T('eodNotYet'), e.ws.length > 0 || isRest(k)],
      tr.steps && ['steps', 'shoe', st > 0 ? `<b dir="ltr">${fmt(st)}</b> ${TH('eodOfGoal', { n: `<span dir="ltr">${fmt(g.steps)}</span>` })}` : T('eodNotYet'), st > 0],
      tr.watch && ['burn', 'bolt', b > 0 ? `<b dir="ltr">${fmt(b)} kcal</b>` : T('eodNotYet'), b > 0],
    ].filter(Boolean);
    const done = rows.filter(r => r[3]).length;
    return `<p class="eod-count" id="eod-count">${T('eodCount', { a: done, b: rows.length })}</p>
      <ul class="eod-sum">${rows.map(([id, ic, val, ok]) => `<li class="${ok ? 'ok' : 'miss'}" id="eod-row-${id}">${id === 'food' ? spr(ic, 'spr', PLATE_PAL) : spr(ic)}<span class="eod-l"><b>${T('eodRow_' + id)}</b><small>${val}</small></span><em>${T(ok ? 'eodDone' : 'eodMissing')}</em></li>`).join('')}</ul>
      ${!tr.steps || !tr.workouts || !tr.watch ? `<p class="fine">${T('eodMoreInSettings')}</p>` : ''}`;
  }
  const eodStepsProg = e => { const g = goals().steps, v = num(e.steps) || 0; return `${pbar('s', g ? v / g : 0, 12)}<p class="hint">${TH('eodStepsGoal', { n: `<span dir="ltr">${fmt(g)}</span>` })}</p>`; };
  function eodStepsStep(e) {
    return `<label class="field"><span>${T('stepsToday')}</span><span class="input-unit"><input id="eod-steps" inputmode="numeric" autocomplete="off" value="${esc(e.steps)}" placeholder="0" data-in="eodIn" data-k="steps"><em>${T('stepsUnit')}</em></span></label>
      <div id="eod-steps-p">${eodStepsProg(e)}</div><p class="fine">${T('eodStepsSrc')}</p>`;
  }
  function eodAct(e) {
    const label = w => (w.type === 'gym' ? gymTitle(w) : w.type === 'other' && w.name ? w.name : t('wtype_' + w.type));
    const ed = e.edit ? e.ws.find(w => w.id === e.edit) : null, gymEdit = ed && ed.type === 'gym';
    const rows = e.ws.map(w => `<li${w.id === e.edit ? ' class="on"' : ''}>${spr(WICON[w.type])}<b dir="ltr">${fmt(w.kcal || 0)} kcal</b><span class="muted">${esc(label(w))}${w.mins ? `${esc(t('sep'))}${esc(qtyUnit(w.mins, 'min'))}` : ''}</span>
      <button type="button" class="icon-btn sm" data-act="eodEditW" data-id="${esc(w.id)}" aria-label="${T('eodEditAct')}">${spr('pencil')}</button><button type="button" class="icon-btn sm" data-act="eodDelW" data-id="${esc(w.id)}" aria-label="${T('delete')}">${spr('x')}</button></li>`).join('');
    return `${e.ws.length ? `<ul class="wlog wk eod-ws" id="eod-ws">${rows}</ul>` : `<p class="hint" id="eod-noact">${T('eodNoAct')}</p>`}
      <h3 class="eod-h">${T(ed ? 'eodEditAct' : 'eodAddAct')}</h3>
      ${gymEdit ? '' : seg('eodType', WTYPES.map(v => [v, T('wtype_' + v), WICON[v]]), e.ty, 'tabs5')}
      <form class="row-form wrap" data-submit="eodAddW" novalidate>
        <label class="field grow"><span>${T('minutes')}</span><input id="eod-mins" inputmode="numeric" autocomplete="off" value="${esc(e.mins)}" placeholder="${T('optional')}" data-in="eodIn" data-k="mins"></label>
        <label class="field grow"><span>${T('kcalBurnedLabel')}</span><input id="eod-kcal" inputmode="numeric" autocomplete="off" value="${esc(e.kcal)}" placeholder="0" data-in="eodIn" data-k="kcal"></label>
        ${e.ty === 'other' && !gymEdit ? `<label class="field grow"><span>${T('workoutName')}</span><input id="eod-name" maxlength="40" autocomplete="off" value="${esc(e.name)}" placeholder="${T('optional')}" data-in="eodIn" data-k="name"></label>` : ''}
        <button type="submit" class="btn wide" id="eod-addw">${spr(ed ? 'check' : 'plus')}<span>${T(ed ? 'eodUpdate' : 'add')}</span></button></form>
      ${ed ? `<button type="button" class="btn link" data-act="eodCancelEdit">${T('cancel')}</button>` : ''}`;
  }
  function eodBal(e) {
    const k = e.k, b = num(e.burn), eaten = dayTotals(k).k, wk = e.ws.reduce((a, x) => a + (x.kcal || 0), 0);
    if (!(b > 0)) return `<p class="hint">${TH('eodBurnNone', { n: `<span dir="ltr">${fmt(eaten)} kcal</span>` })}</p>`;
    if (!hasLog(k)) return `<p class="hint">${T('balNeedFood')}</p>`;
    const bal = Math.round(b) - eaten; // the watch total already holds every workout: nothing is added to it
    return `<dl class="bal"><div><dt>${T('balBurn')}</dt><dd dir="ltr">${fmt(b)}</dd></div><div><dt>${T('balEaten')}</dt><dd dir="ltr">− ${fmt(eaten)}</dd></div>
      <div class="bal-r ${bal >= 0 ? 'def' : 'sur'}"><dt>${balWord(bal, k)}</dt><dd dir="ltr" id="eod-bal-n">${fmt(Math.abs(bal))}</dd></div></dl>
      ${wk ? `<p class="fine" id="eod-incl">${TH('eodBurnIncl', { n: `<span dir="ltr">${fmt(wk)} kcal</span>` })}</p>` : ''}`;
  }
  function eodBurn(e) {
    return `<label class="field"><span>${T('watchTotal')}</span><span class="input-unit"><input id="eod-burn" inputmode="numeric" autocomplete="off" value="${esc(e.burn)}" placeholder="0" data-in="eodIn" data-k="burn"><em>kcal</em></span></label>
      <div id="eod-bal">${eodBal(e)}</div><p class="fine">${T('eodBurnNote')}</p>`;
  }
  // Checks the step on screen before moving on; false keeps you there with a message.
  function eodCheck(e) {
    if (e.list[e.i] === 'act' && (String(e.kcal).trim() || String(e.mins).trim())) { F.eodAddW(); return !e.err; } // typed but not added yet
    const id = e.list[e.i], v = id === 'steps' ? num(e.steps) : id === 'burn' ? num(e.burn) : NaN;
    const bad = id === 'steps' && String(e.steps).trim() && !(v >= 0 && v <= 100000) ? 'stepsTooBig' : id === 'burn' && String(e.burn).trim() && !(v >= 0 && v <= 20000) ? 'burnTooBig' : '';
    e.err = bad ? t(bad) : '';
    if (bad) { refreshSheet(topSheet('eod')); const el = document.getElementById('eod-' + id); if (el) el.focus(); }
    return !bad;
  }
  function eodGo(i) {
    const e = UI.eod; e.i = Math.max(0, Math.min(e.list.length - 1, i)); e.err = '';
    refreshSheet(topSheet('eod'));
    const s = topSheet('eod'); if (s) { s.layer.querySelector('.sheet').scrollTop = 0; const f = s.layer.querySelector('.eod-body input'); (f || s.layer.querySelector('.sheet')).focus({ preventScroll: true }); }
  }
  // "Skip" leaves the step as it was when the review opened.
  function eodReset(e, id) {
    if (id === 'steps') e.steps = e.steps0;
    if (id === 'burn') e.burn = e.burn0;
    if (id === 'act') { e.ws = e.ws0.map(w => Object.assign({}, w)); e.del = []; e.edit = null; e.mins = e.kcal = e.name = ''; }
  }
  function eodSave() {
    const e = UI.eod; if (!e || e.saved || !eodCheck(e)) return;
    const d = dayGet(e.k, true), had = new Set((d.workouts || []).map(w => w.id));
    if (e.steps !== e.steps0) { const v = num(e.steps); d.steps = v > 0 ? Math.round(v) : null; }
    if (e.burn !== e.burn0) { const v = num(e.burn); d.burn = v > 0 ? Math.round(v) : null; }
    const del = new Set(e.del), byId = new Map(e.ws.map(w => [w.id, w]));
    d.workouts = (d.workouts || []).filter(w => !del.has(w.id)).map(w => {
      const x = byId.get(w.id); if (!x) return w;
      Object.assign(w, { type: x.type, mins: x.mins, kcal: x.kcal, name: x.name });
      if (w.type !== 'gym') { delete w.day; delete w.ex; }
      return w;
    });
    for (const w of e.ws) if (!had.has(w.id) && !del.has(w.id)) d.workouts.push(Object.assign({}, w));
    d.eod = Date.now(); e.saved = true;
    save(); closeSheet(); render(); toast(t('eodSaved'));
  }
  // The reminder: a notification only while the page is hidden and allowed; otherwise the Home button
  // turns into a quiet nudge. Browsers can't wake a closed web app on a schedule, so it never claims to.
  const REMIND_LAST = 'qoot:remindLast';
  let remindTimer = null;
  function scheduleRemind() {
    clearTimeout(remindTimer); remindTimer = null;
    if (!S.settings.remind.on || S.demo || !S.onboarded) return;
    const k = todayKey(), now = Date.now(), past = now >= remindAt(k);
    if (past) remindFire(k);
    const next = past ? remindAt(addDays(k, 1)) : remindAt(k);
    remindTimer = setTimeout(scheduleRemind, Math.min(Math.max(next - now, 1000) + 500, 2147483647));
  }
  function remindFire(k) {
    const d = S.days[k];
    if ((d && d.eod) || localStorage.getItem(REMIND_LAST) === k) return;
    try { localStorage.setItem(REMIND_LAST, k); } catch (err) { /* private mode */ }
    if (UI.tab === 'home' && !sheets.length && S.onboarded && !needAuth()) render();
    if (document.visibilityState === 'visible' || remindPerm() || Notification.permission !== 'granted' || !navigator.serviceWorker) return;
    navigator.serviceWorker.ready.then(reg => reg.showNotification(t('eodTitle'), { body: t('eodNotifBody'), tag: 'qoot-eod', icon: 'icons/icon-192.png', data: { url: './?eod=1' } })).catch(() => { /* no notification, the button still shows */ });
  }
  function installBlock() {
    if (PREVIEW) return '';
    const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
    if (standalone) return '';
    if (installEvt) return `<button type="button" class="btn primary" data-act="install">${spr('download')}<span>${T('install')}</span></button>`;
    return `<p class="fine">${T(/iphone|ipad|ipod/i.test(navigator.userAgent) ? 'installIOS' : 'installHint')}</p>`;
  }
  // A visible install bar on the welcome and home screens, so people find it without opening Settings.
  const INSTALL_KEY = 'qoot:installHide';
  function installBar() {
    if (PREVIEW || SINGLE) return '';
    const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
    if (standalone) return '';
    try { if (localStorage.getItem(INSTALL_KEY)) return ''; } catch (e) { /* storage blocked */ }
    // Pick the steps for this browser: a real install button where the browser offers one,
    // otherwise written steps, so the bar is never missing.
    const ua = navigator.userAgent;
    const ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const inApp = /FBAN|FBAV|Instagram|WhatsApp|Snapchat|Line\/|Twitter|TikTok|musical_ly|; wv\)/i.test(ua);
    let hint = 'installHint';
    if (inApp) hint = 'installInApp';
    else if (ios) hint = /CriOS|FxiOS|EdgiOS/i.test(ua) ? 'installIOSOther' : 'installIOS';
    else if (/SamsungBrowser/i.test(ua)) hint = 'installSamsung';
    const body = installEvt
      ? `<span>${T('installBar')}</span><span class="row-btns"><button type="button" class="btn sm primary" id="install-bar-btn" data-act="install">${spr('download')}<span>${T('install')}</span></button>`
      : `<span>${T(hint)}</span><span class="row-btns">`;
    return `<div class="demo-bar install-bar" id="install-bar">${body}<button type="button" class="icon-btn sm" data-act="hideInstall" aria-label="${T('close')}">${spr('x')}</button></span></div>`;
  }
  function viewSettings() {
    const s = S.settings, g = S.goals;
    return `${topbar()}<div class="page"><h1 class="pt">${T('tab_settings')}</h1>${accountCard()}
      <section class="card"><h2 class="ch">${T('goalsTitle')}</h2><p class="fine">${T('goalsHint')}</p>${goalsForm()}
        <button type="button" class="btn" data-act="openCalc">${T('calcHelper')}</button></section>
      <section class="card"><h2 class="ch">${T('weekTitle')}</h2>${weekForm()}</section>
      <section class="card" id="ai-card"><h2 class="ch">${spr('sparkle', 'spr c-k')}${T('aiTitle')}</h2>${aiForm()}</section>
      <section class="card" id="track-card"><h2 class="ch">${spr('shoe', 'spr c-s')}${T('trackTitle')}</h2><p class="fine">${T('trackSettingsHint')}</p>${trackForm('settings')}</section>
      <section class="card"><h2 class="ch">${T('waterTitle')}</h2>
        <label class="field"><span>${T('waterGoal')}</span><span class="input-unit"><input id="goal-water" inputmode="numeric" autocomplete="off" value="${fmtIn(g.water)}" data-in="goal" data-k="water"><em>ml</em></span></label></section>
      <section class="card"><h2 class="ch">${T('library')}</h2><div class="btn-row">
        <button type="button" class="btn" id="lib-btn" data-act="openLib">${spr('list')}<span>${T('libraryN', { a: S.meals.length, b: S.foods.length })}</span></button></div></section>
      <section class="card"><h2 class="ch">${T('appTitle')}</h2>
        <label class="field"><span>${T('yourName')}</span><input id="user-name" maxlength="40" autocomplete="off" value="${esc(s.name)}" placeholder="${T('optional')}" data-in="userName"></label>
        <div class="field"><span>${T('language')}</span>${seg('lang', Object.keys(I18N).map(k => [k, I18N[k].label]), lang())}</div>${installBlock()}</section>
      <section class="card"><h2 class="ch">${T('dataTitle')}</h2><p class="fine cloud-st" id="cloud-st" data-state="${CL.state}">${cloudText()}</p>${PREVIEW ? `<p class="fine">${T('previewLimits')}</p>` : ''}<div class="btn-row">
        <button type="button" class="btn" id="export-file" data-act="exportFile">${spr('download')}<span>${T('exportFile')}</span></button>
        <button type="button" class="btn" id="export-copy" data-act="exportCopy">${spr('copy')}<span>${T('exportCopy')}</span></button>
        <button type="button" class="btn" id="import-btn" data-act="importData">${spr('upload')}<span>${T('importData')}</span></button>
        <button type="button" class="btn danger" id="reset-btn" data-act="reset">${spr('trash')}<span>${T('reset')}</span></button></div></section>
      <section class="card about">${nightScene()}<div class="about-logo">${wordmark('wm-big')}</div><p>${T('aboutBody')}</p><p class="fine">${T('disclaimer')}</p>${betaNote()}
        <p class="fine">${T('version', { v: VERSION })}${REPO_URL ? `${esc(t('sep'))}<a href="${esc(REPO_URL)}" target="_blank" rel="noopener">${T('sourceCode')}</a>` : ''}</p></section>${deleteAccountRow()}</div>`;
  }
  // Signed in on a device without the account's data: until it's known what is there, no setup as if it were empty.
  function viewLoading() {
    const bad = CL.state === 'fail';
    return `<main class="onboard" id="acct-load"><div class="ob-head"><div class="brand">${wordmark('wm-hero')}${betaTag()}</div></div>${nightScene()}
      <h1 class="ob-t">${T(bad ? 'loadFailed' : 'loadTitle')}</h1><p class="lede" role="status">${T(bad ? 'loadFailedBody' : 'loadBody')}</p><p class="fine center" id="load-n"></p>
      <div class="ob-acts">${bad ? `<button type="button" class="btn primary big" data-act="loadAgain">${T('loadAgain')}</button>` : ''}<button type="button" class="btn big" data-act="loadSkip">${T('loadSkip')}</button></div></main>`;
  }
  function viewOnboarding() {
    return `<main class="onboard"><div class="ob-head"><div class="brand">${wordmark('wm-hero')}${betaTag()}</div>${seg('lang', Object.keys(I18N).map(k => [k, I18N[k].label]), lang())}</div>
      ${installBar()}${nightScene()}<h1 class="ob-t">${T('obTitle')}</h1><p class="lede">${T('obBody')}</p>
      <section class="card"><h2 class="ch">${T('goalsTitle')}</h2><p class="fine">${T('goalsHint')}</p>${goalsForm()}
        <button type="button" class="btn" data-act="openCalc">${T('calcHelper')}</button></section>
      <section class="card"><h2 class="ch">${T('weekTitle')}</h2>${weekForm()}</section>
      <div class="ob-acts"><button type="button" class="btn primary big" id="ob-start" data-act="finishOnboard">${T('obStart')}</button>
        <button type="button" class="btn big" id="ob-demo" data-act="demo">${T('obDemo')}</button></div>
      <p class="fine center" id="cloud-st" data-state="${CL.state}">${cloudText()}</p>${rescueNote()}</main>`;
  }

  /* ================= Sheets ================= */
  const sheets = [];
  const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function openSheet(renderFn, opts = {}) {
    if (['confirm', 'pw', 'delacct'].includes(opts.kind)) toastOff(); // it would cover the question, or the field
    const layer = document.createElement('div');
    layer.className = 'layer';
    layer.innerHTML = `<div class="backdrop" data-act="closeSheet"></div><section class="sheet${opts.cls ? ' ' + opts.cls : ''}" role="dialog" aria-modal="true" tabindex="-1"></section>`;
    const s = { renderFn, opts, layer, kind: opts.kind || '', prev: document.activeElement };
    sheets.push(s);
    layer.querySelector('.sheet').innerHTML = renderFn();
    const h = layer.querySelector('.sh-head h2, .confirm h2');
    if (h) layer.querySelector('.sheet').setAttribute('aria-label', h.textContent.trim());
    sheetRoot.append(layer);
    syncInert();
    requestAnimationFrame(() => layer.classList.add('open'));
    if (opts.onMount) opts.onMount(layer); else layer.querySelector('.sheet').focus({ preventScroll: true });
    return s;
  }
  function closeSheet() {
    const s = sheets.pop(); if (!s) return;
    if (s.opts.onClose) s.opts.onClose();
    s.layer.classList.remove('open'); s.layer.classList.add('closing');
    s.layer.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    setTimeout(() => s.layer.remove(), reduceMotion() ? 0 : 200);
    syncInert();
    const top = sheets[sheets.length - 1];
    const target = s.prev && s.prev.isConnected ? s.prev : top ? top.layer.querySelector('.sheet') : null;
    if (target && target.focus) target.focus({ preventScroll: true });
    if (CL.renderLater && !sheets.length) { CL.renderLater = false; render(); }
    if (CL.later && !sheets.length) setTimeout(syncLater, 0);
  }
  function closeAll() { while (sheets.length) closeSheet(); }
  function refreshSheet(s = sheets[sheets.length - 1]) {
    if (!s) return;
    const el = s.layer.querySelector('.sheet'), y = el.scrollTop;
    el.innerHTML = s.renderFn(); el.scrollTop = y;
  }
  const topSheet = kind => { for (let i = sheets.length - 1; i >= 0; i--) if (sheets[i].kind === kind) return sheets[i]; return null; };
  function syncInert() {
    appEl.inert = sheets.length > 0;
    document.body.classList.toggle('locked', sheets.length > 0);
    sheets.forEach((s, i) => { s.layer.inert = i < sheets.length - 1; });
  }
  let confirmYes = null;
  function confirmBox({ title, body, ok, more = '' }) {
    return new Promise(res => {
      let answered = false;
      confirmYes = () => { answered = true; closeSheet(); };
      openSheet(() => `<div class="confirm"><h2>${esc(title)}</h2><p>${esc(body)}</p>${more}<div class="sh-actions"><button type="button" class="btn grow" data-act="confirmNo">${T('cancel')}</button><button type="button" class="btn danger-fill grow" id="confirm-yes" data-act="confirmYes">${esc(ok)}</button></div></div>`,
        { kind: 'confirm', cls: 'small', onClose: () => res(answered), onMount: l => l.querySelector('[data-act=confirmNo]').focus() });
    });
  }
  // Shared pieces
  function preview(n, ok) {
    return `<div class="prev"><div class="prev-k" dir="ltr"><b>${ok ? fmt(n.k) : '–'}</b> kcal</div>${ok ? mbadges(n) : ''}</div>`;
  }
  function macroInputs(key, o, hint) {
    const auto = kcalOf({ p: num(o.p) || 0, c: num(o.c) || 0, f: num(o.f) || 0 });
    const inp = (k, unit) => `<label class="field"><span class="flbl${k !== 'k' ? ' m-' + k : ''}">${k !== 'k' ? `<i>${T('l' + k)}</i>` : ''}${T(MNAME[k])}</span><span class="input-unit"><input id="${key}-${k}" inputmode="decimal" autocomplete="off" value="${esc(o[k] == null ? '' : o[k])}" placeholder="${k === 'k' ? fmt(auto) : '0'}" data-in="mac" data-key="${key}" data-k="${k}"><em>${unit}</em></span></label>`;
    return `<div class="g4">${inp('p', 'g')}${inp('f', 'g')}${inp('c', 'g')}${inp('k', 'kcal')}</div><p class="fine" id="${key}-hint">${esc(hint || t('kcalAutoHint'))}</p>`;
  }
  const valsOf = o => { const p = num(o.p) || 0, f = num(o.f) || 0, c = num(o.c) || 0, k = num(o.k); return { p, f, c, k: isFinite(k) ? k : kcalOf({ p, f, c }) }; };
  function photoPicker(key) {
    const st = UI[key], src = st.photoData || (st.photoRemoved ? null : photoSrc(st.photo));
    return `<div class="pp">${src ? `<img src="${esc(src)}" alt="">` : `<span class="pp-empty">${spr('camera')}</span>`}
      <div class="pp-acts"><label class="btn sm pp-btn">${spr('camera')}<span>${T(src ? 'changePhoto' : 'addPhoto')}</span><input type="file" accept="image/*" data-ch="photo" data-key="${key}"></label>
      ${src ? `<button type="button" class="btn sm" data-act="removePhoto" data-key="${key}">${spr('trash')}<span>${T('removePhoto')}</span></button>` : ''}</div></div>`;
  }
  async function storePhoto(st) {
    if (st.photoData) return putPhoto(st.photoData);
    return st.photoRemoved ? null : (st.photo || null);
  }

  /* ----- Add sheet: type it (AI), saved, Open Food Facts, manual ----- */
  function openAdd(mode = 'log', opts = {}) {
    const saved = UI.add;
    UI.add = { mode, type: opts.type || guessType(), tab: mode === 'log' && !(PREVIEW && UI.addTab === 'off') ? UI.addTab : mode === 'log' ? 'ai' : 'saved', q: '' };
    if (mode === 'log') {
      UI.qk = { name: '', p: '', f: '', c: '', k: '', photo: null, photoData: null, save: true };
      UI.ai = { text: '', busy: false, items: [], unknown: [], err: '', saveMeal: false, mealName: '' };
      UI.off = { q: '', state: '', items: [] };
    }
    const ai = mode === 'log' ? UI.ai : null;
    openSheet(renderAdd, { kind: 'add', cls: 'tall', onClose: () => { if (ai && ai.ctl) ai.ctl.abort(); UI.add = saved; } });
  }
  function renderAdd() {
    const a = UI.add;
    const title = a.mode === 'log' ? t('addTo', { meal: t('type_' + a.type) }) : a.mode === 'pick' ? t('pickFood') : t('library');
    const tabs = a.mode === 'log' ? seg('addTab', [['ai', t('aiTab'), 'sparkle'], ['saved', t('savedTab'), 'list'], ...(PREVIEW ? [] : [['off', t('offTab'), 'barcode']]), ['manual', t('manualTab'), 'pencil']], a.tab, 'tabs') : '';
    return `<div class="sh-head"><h2 class="add-title">${esc(title)}</h2>${closeBtn()}</div>
      ${a.mode === 'log' ? typeChips(a.type, 'addType') : ''}${tabs}
      <div class="add-body">${renderAddBody()}</div>`;
  }
  function renderAddBody() {
    const a = UI.add;
    if (a.tab === 'ai') return aiTab();
    if (a.tab === 'off') return offTab();
    if (a.tab === 'manual') return quickForm(false);
    return savedTab();
  }
  function refreshAdd() { const s = topSheet('add'); const el = s && s.layer.querySelector('.add-body'); if (el) el.innerHTML = renderAddBody(); }
  function savedTab() {
    const a = UI.add, pick = a.mode === 'pick';
    const meals = pick ? [] : S.meals.filter(m => !a.q || matches(a.q, m.name)).sort((x, y) => (y.last || 0) - (x.last || 0));
    const foods = S.foods.filter(f => !a.q || matches(a.q, f.name)).sort((x, y) => x.name.localeCompare(y.name, loc()));
    const none = !S.meals.length && !S.foods.length;
    return `<div class="new-row">${pick ? '' : `<button type="button" class="btn sm" id="new-meal" data-act="newMeal">${spr('plus')}<span>${T('newMeal')}</span></button>`}<button type="button" class="btn sm" id="new-food" data-act="newFood">${spr('plus')}<span>${T('newFood')}</span></button></div>
      ${none ? '' : `<div class="search">${spr('search')}<input class="q-in" type="search" value="${esc(a.q)}" placeholder="${T('searchSaved')}" aria-label="${T('search')}" data-in="addQ" autocomplete="off"></div>`}
      <div id="saved-list">${savedList(meals, foods)}</div>`;
  }
  function savedList(meals, foods) {
    const a = UI.add, pick = a.mode === 'pick';
    if (!S.meals.length && !S.foods.length) return `<p class="hint">${T('noSaved')}</p>`;
    if (!meals.length && !foods.length) return `<p class="hint">${T('noMatches')}</p>`;
    return `${meals.length ? `<h3 class="sub-h">${T('myMeals')}</h3><ul class="flist">${meals.map(mealRow).join('')}</ul>` : ''}
      ${foods.length ? `${pick ? '' : `<h3 class="sub-h">${T('myFoods')}</h3>`}<ul class="flist">${foods.map(foodRow).join('')}</ul>` : ''}
      ${!pick && !S.foods.length ? `<p class="fine">${T('noFoods')}</p>` : ''}`;
  }
  function mealRow(m) {
    const per = mealPer(m);
    return `<li class="fr"><button type="button" class="fr-main" data-act="pickMeal" data-id="${esc(m.id)}">${thumb(m.photo, m.type)}<span class="fr-t"><b>${esc(m.name)}</b>${mbadges(per)}</span><span class="fr-k" dir="ltr">${fmt(per.k)}</span></button>
      <button type="button" class="icon-btn sm" data-act="editMeal" data-id="${esc(m.id)}" aria-label="${T('edit')}">${spr('pencil')}</button></li>`;
  }
  function foodRow(f) {
    return `<li class="fr"><button type="button" class="fr-main" data-act="pickFoodItem" data-id="${esc(f.id)}"><span class="fr-t"><b>${esc(f.name)}</b><small>${T('perAmount', { n: fmt(f.amt, 2), u: unitLabel(f.unit) })}</small></span><span class="fr-k" dir="ltr">${fmt(f.k)}</span></button>
      <button type="button" class="icon-btn sm" data-act="editFood" data-id="${esc(f.id)}" aria-label="${T('edit')}">${spr('pencil')}</button></li>`;
  }
  function quickForm(editing) {
    const q = UI.qk;
    return `<form class="form" id="quick-form" data-submit="saveQuick" novalidate>${photoPicker('qk')}
      <label class="field"><span>${T('mealName')}</span><input id="qk-name" maxlength="80" autocomplete="off" value="${esc(q.name)}" placeholder="${T('quickDefault')}" data-in="qkName"></label>
      ${macroInputs('qk', q)}
      ${editing ? '' : `<label class="check"><input type="checkbox" id="qk-save" data-ch="qkSave"${q.save ? ' checked' : ''}><span>${T('saveToMeals')}</span></label>`}
      <p class="err" id="qk-err" role="alert"></p>
      <div class="sh-actions">${editing ? `<button type="button" class="btn danger" data-act="deleteEntry" data-id="${esc(q.entry.id)}">${spr('trash')}<span>${T('delete')}</span></button>` : ''}
        <button type="submit" class="btn primary grow" id="qk-go">${editing ? T('saveChanges') : T('addTo', { meal: t('type_' + UI.add.type) })}</button></div></form>`;
  }

  /* ----- "Type what you ate": your own foods first, then AI for the rest ----- */
  let SAMPLE = null; // Claude, when this page runs as a Claude artifact
  if (window.claude && typeof window.claude.use === 'function') {
    window.claude.use('sample').then(fn => { SAMPLE = fn || null; if (SAMPLE && UI.add && UI.add.tab === 'ai') refreshAdd(); }).catch(() => { SAMPLE = null; });
  }
  const aiReady = () => { const a = S.settings.ai; return !!SAMPLE || (!PREVIEW && ((a.provider === 'anthropic' && !!a.key) || (a.provider === 'openai' && !!a.base && !!a.model))); };
  const NUMW = Object.fromEntries(Object.entries({ واحد: 1, وحدة: 1, اثنين: 2, اثنتين: 2, ثنتين: 2, ثنين: 2, اتنين: 2, ثلاث: 3, ثلاثة: 3, أربع: 4, أربعة: 4, خمس: 5, خمسة: 5, ست: 6, ستة: 6, سبع: 7, سبعة: 7, ثمان: 8, ثمانية: 8, تسع: 9, تسعة: 9, عشر: 10, عشرة: 10, نص: 0.5, نصف: 0.5, ربع: 0.25, one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5 }).map(([k, v]) => [norm(k), v]));
  const UNITW = {};
  Object.entries({
    piece: 'حبة حبات حب قطعة قطع piece pieces pc pcs', slice: 'شريحة شرائح شرايح slice slices', cup: 'كوب أكواب كاسة كاسات كاس cup cups glass',
    tbsp: 'ملعقة ملاعق tbsp tablespoon tablespoons spoon spoons', tsp: 'tsp teaspoon teaspoons', g: 'جرام جم غرام غ g gram grams gr',
    ml: 'مل ملي مللي ml', scoop: 'سكوب سكوبات مغرفة مغارف scoop scoops', serving: 'حصة حصص صحن صحون serving servings plate bowl', kg: 'كيلو كجم kg', l: 'لتر l liter litre',
  }).forEach(([u, ws]) => ws.split(' ').forEach(w => { UNITW[norm(w)] = u; }));
  const DUALW = Object.fromEntries(Object.entries({ حبتين: 'piece', قطعتين: 'piece', شريحتين: 'slice', كوبين: 'cup', كاستين: 'cup', ملعقتين: 'tbsp', سكوبين: 'scoop', مغرفتين: 'scoop', حصتين: 'serving', صحنين: 'serving' }).map(([k, v]) => [norm(k), v]));
  const STOPW = new Set('أكلت اكلت شربت فطرت تغديت تعشيت تقريبا تقريبًا من في على مع حق i ate had drank some of the with about'.split(' ').map(norm));
  function stem(w) {
    let s = w;
    if (s.length > 3 && s.startsWith('ال')) s = s.slice(2);
    for (const suf of ['يات', 'ات', 'ين', 'ون', 'ه', 's']) if (s.length - suf.length >= 2 && s.endsWith(suf)) { s = s.slice(0, -suf.length); break; }
    return s;
  }
  const nameStems = name => norm(name).split(' ').filter(w => !STOPW.has(w)).map(stem).filter(w => w.length >= 2);
  const sameStem = (a, b) => a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));
  // A word starting with و is "and + word" unless one of your foods has that word (بروتين واي، ورق عنب).
  const knownWord = w => { const s = stem(norm(w)); return s.length >= 3 && S.foods.some(f => nameStems(f.name).includes(s)); };
  const savedStems = () => new Set([...S.foods, ...S.meals].flatMap(x => nameStems(x.name)));
  function splitItems(text) {
    const segs = asciiDigits(text).replace(/[،,؛;+\n]+/g, '|').replace(/\s+(and|with|مع)\s+/gi, '|').split('|');
    const out = [];
    for (const seg of segs) {
      let cur = [];
      for (const w of seg.trim().split(/\s+/).filter(Boolean)) {
        if (w === 'و') { if (cur.length) out.push(cur.join(' ')); cur = []; continue; }
        if (/^و\S{2,}/.test(w) && cur.length && !knownWord(w)) { out.push(cur.join(' ')); cur = [w.slice(1)]; continue; }
        cur.push(w);
      }
      if (cur.length) out.push(cur.join(' '));
    }
    return out;
  }
  function parseItem(seg) {
    let qty = null, unit = null, s = seg;
    const m = s.match(/\d+(?:\.\d+)?/);
    if (m) { qty = parseFloat(m[0]); s = s.replace(m[0], ' '); }
    const words = norm(s).split(' ').filter(Boolean), rest = [], known = savedStems();
    for (let i = 0; i < words.length; i++) {
      let w = words[i];
      if (qty == null && w.length >= 5 && w.endsWith('تين') && known.has(w.slice(0, -3))) { qty = 2; w = w.slice(0, -3); }
      if (qty == null && NUMW[w] != null) { qty = NUMW[w]; continue; }
      if (!unit && DUALW[w]) { unit = DUALW[w]; if (qty == null) qty = 2; continue; }
      if (!unit && UNITW[w]) {
        unit = UNITW[w];
        if (unit === 'tbsp' && /^صغ/.test(words[i + 1] || '')) { unit = 'tsp'; i++; } else if (unit === 'tbsp' && /^كب/.test(words[i + 1] || '')) i++;
        continue;
      }
      if (STOPW.has(w)) continue;
      rest.push(w);
    }
    if (unit === 'kg') { unit = 'g'; qty = (qty || 1) * 1000; }
    if (unit === 'l') { unit = 'ml'; qty = (qty || 1) * 1000; }
    return { text: seg.trim(), qty, unit, words: rest };
  }
  function bestMatch(words) {
    const q = words.map(stem).filter(w => w.length >= 2);
    if (!q.length) return null;
    let best = null;
    for (const [kind, list] of [['food', S.foods], ['meal', S.meals]]) {
      for (const x of list) {
        const n = nameStems(x.name); if (!n.length) continue;
        if (!q.every(w => n.some(v => sameStem(v, w)))) continue; // every word typed must be in the name
        const score = q.length / n.length; // prefer names without extra words
        if (!best || score > best.score) best = { kind, x, score };
      }
    }
    return best;
  }
  const COUNTISH = ['piece', 'slice', 'serving'];
  const ML_OF = { cup: 240, tbsp: 15, tsp: 5 };
  function resolveLocal(it) {
    if (!it.words.length) return null;
    const mt = bestMatch(it.words); if (!mt) return null;
    const n = it.qty == null ? 1 : it.qty;
    if (mt.kind === 'meal') {
      if (it.unit && !COUNTISH.includes(it.unit)) return null;
      const per = mealPer(mt.x);
      return { name: mt.x.name, kind: 'meal', ref: mt.x.id, qty: n, unit: 'serving', per, tot: mul(per, n), mine: true };
    }
    const f = mt.x, U = f.unit, per = perUnit(f), gram = u => u === 'g' || u === 'ml';
    let q = null;
    if (!it.unit) q = gram(U) ? (it.qty != null && it.qty >= 20 ? it.qty : null) : n; // "200 رز" means grams
    else if (it.unit === U || (COUNTISH.includes(it.unit) && COUNTISH.includes(U)) || (gram(it.unit) && gram(U))) q = n;
    else if (U === 'ml' && ML_OF[it.unit]) q = n * ML_OF[it.unit]; // a cup of milk is about 240 ml
    if (q == null) return null;
    return { name: f.name, kind: 'food', ref: f.id, qty: q, unit: U, per, tot: mul(per, q), mine: true };
  }
  function aiPrompt(text) {
    const foods = S.foods.slice(0, 150).map(f => `- ${f.name}: per ${fmtIn(f.amt)} ${f.unit} = ${round(f.k)} kcal, protein ${f.p} g, fat ${f.f} g, carbs ${f.c} g`).join('\n');
    return `You are the nutrition calculator inside a food diary app. The person wrote what they ate, in Arabic (often Saudi dialect) or English.
Split it into separate foods and give the TOTAL nutrition for the amount eaten of each one.
When an item matches one of their saved foods below, use those values scaled to the amount; otherwise use typical values (USDA-style) and a normal portion when no amount is given.
Reply with only JSON, no other text: {"items":[{"name":"short name in the person's language","qty":number,"unit":"g|ml|piece|slice|cup|tbsp|tsp|scoop|serving","kcal":number,"p":number,"f":number,"c":number,"mine":true|false}]}
"p", "f" and "c" are grams of protein, fat and carbohydrate. "mine" is true only when you used a saved food. Leave out anything that is not food or drink.

Saved foods:
${foods || '(none)'}

What they ate:
${text}`;
  }
  const looseJSON = s => { const txt = String(s || ''); try { return JSON.parse(txt); } catch (e) { const a = txt.indexOf('{'), b = txt.lastIndexOf('}'); try { if (a >= 0 && b > a) return JSON.parse(txt.slice(a, b + 1)); } catch (e2) { /* falls through */ } throw { code: 'invalid_json' }; } };
  async function aiCall(prompt, signal) {
    if (SAMPLE) return typeof SAMPLE.json === 'function' ? SAMPLE.json(prompt, { modelTier: 'quick', signal }) : looseJSON((await SAMPLE(prompt, { modelTier: 'quick', signal })).text);
    const a = S.settings.ai;
    let r;
    try {
      if (a.provider === 'anthropic') {
        r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-api-key': a.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify({ model: a.model || AI_MODEL, max_tokens: 1500, messages: [{ role: 'user', content: prompt }] }) });
      } else {
        r = await fetch(a.base.replace(/\/+$/, '') + '/chat/completions', { method: 'POST', signal, headers: Object.assign({ 'content-type': 'application/json' }, a.key ? { authorization: 'Bearer ' + a.key } : {}), body: JSON.stringify({ model: a.model, temperature: 0.2, messages: [{ role: 'user', content: prompt }] }) });
      }
    } catch (e) { if (e && e.name === 'AbortError') throw { code: 'cancelled' }; throw { code: 'network' }; }
    if (r.status === 401 || r.status === 403) throw { code: 'bad_key' };
    if (r.status === 429) throw { code: 'rate_limited' };
    if (!r.ok) throw { code: 'upstream_error' };
    const j = await r.json();
    return looseJSON(a.provider === 'anthropic' ? (j.content || []).map(c => c.text || '').join('') : j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '');
  }
  function aiItems(res) {
    const arr = Array.isArray(res) ? res : res && Array.isArray(res.items) ? res.items : [];
    return arr.slice(0, 25).map(x => {
      const g = v => { const n = num(v); return isFinite(n) && n > 0 ? n : 0; };
      const p = g(x.p), f = g(x.f), c = g(x.c), k0 = num(x.kcal != null ? x.kcal : x.k), q = num(x.qty);
      return { name: String(x.name || '').trim().slice(0, 80) || t('quickDefault'), kind: 'ai', qty: isFinite(q) && q > 0 ? q : null, unit: UNITS.includes(x.unit) ? x.unit : null, tot: r4({ k: isFinite(k0) && k0 >= 0 ? k0 : kcalOf({ p, f, c }), p, f, c }), mine: !!x.mine };
    }).filter(x => x.tot.k > 0);
  }
  const aiErr = e => t({ bad_key: 'aiErrKey', network: 'aiErrNet', rate_limited: 'aiErrLimit', not_granted: 'aiErrDenied', sampling_disabled: 'aiErrDenied', invalid_json: 'aiErrBad' }[e && e.code] || 'aiErrNet');
  async function runAI() {
    const st = UI.ai, text = st.text.trim();
    if (!text) { st.err = t('aiEmpty'); refreshAdd(); return; }
    const parts = splitItems(text).map(parseItem), found = [], missing = [];
    parts.forEach(p => { const r = resolveLocal(p); if (r) found.push(r); else if (p.words.length) missing.push(p); });
    Object.assign(st, { items: found, unknown: [], err: '' });
    if (missing.length && aiReady()) {
      st.busy = true; st.ctl = new AbortController(); refreshAdd();
      try { st.items = found.concat(aiItems(await aiCall(aiPrompt(missing.map(p => p.text).join('، ')), st.ctl.signal))); }
      catch (e) {
        if (e && (e.code === 'cancelled' || e.name === 'AbortError')) return;
        if (e && e.code === 'not_granted') SAMPLE = null; // declined: carry on with saved foods only, and don't ask again
        st.err = aiErr(e); st.unknown = missing.map(p => p.text);
      }
      st.busy = false; st.ctl = null;
    } else st.unknown = missing.map(p => p.text);
    if (!st.items.length && !st.unknown.length && !st.err) st.err = t('aiNothing');
    st.mealName = st.items.map(i => i.name).join('، ');
    if (UI.ai === st) refreshAdd();
  }
  const aiLabel = it => (it.qty ? (it.unit ? qtyUnit(it.qty, it.unit) : '×' + fmt(it.qty, 1)) : '');
  function aiTab() {
    const st = UI.ai, tot = sum4(st.items.map(i => i.tot));
    return `<form class="ai-form" data-submit="aiRun" novalidate><label class="field"><span class="sr">${T('aiTab')}</span><textarea id="ai-text" rows="3" maxlength="600" placeholder="${T('aiPh')}" data-in="aiText"${st.busy ? ' disabled' : ''}>${esc(st.text)}</textarea></label>
        <button type="submit" class="btn primary" id="ai-go"${st.busy ? ' disabled' : ''}>${spr('sparkle')}<span>${T(st.busy ? 'aiThinking' : 'aiGo')}</span></button></form>
      ${aiReady() ? '' : `<p class="fine">${T(PREVIEW ? 'aiOffHintClaude' : 'aiOffHint')}</p>`}
      ${st.err ? `<p class="err" role="alert">${esc(st.err)}</p>` : ''}
      ${st.items.length ? `<ul class="ai-list">${st.items.map((it, i) => `<li class="ai-it"><span class="ai-n"><b>${esc(it.name)}</b><small>${esc(aiLabel(it))}${it.mine ? `<em class="tag mine">${T('aiFromMine')}</em>` : `<em class="tag">${T('aiEstimate')}</em>`}</small></span>
            <b class="ai-k" dir="ltr">${fmt(it.tot.k)}</b><button type="button" class="icon-btn sm" data-act="aiDel" data-i="${i}" aria-label="${T('delete')}">${spr('x')}</button>${mbadges(it.tot)}</li>`).join('')}</ul>
        <div class="ai-tot"><span>${T('aiTotal')}</span><b dir="ltr">${fmt(tot.k)} kcal</b>${mbadges(tot)}</div>
        <label class="check"><input type="checkbox" id="ai-save" data-ch="aiSave"${st.saveMeal ? ' checked' : ''}><span>${T('aiSaveMeal')}</span></label>
        ${st.saveMeal ? `<label class="field"><span>${T('mealName')}</span><input id="ai-name" maxlength="80" autocomplete="off" value="${esc(st.mealName)}" data-in="aiName"></label>` : ''}
        ${st.items.some(i => !i.mine) ? `<p class="fine">${T('aiCheck')}</p>` : ''}
        <button type="button" class="btn primary wide" id="ai-add" data-act="aiAdd">${T('addTo', { meal: t('type_' + UI.add.type) })}</button>` : ''}
      ${st.unknown.length ? `<ul class="ai-unk">${st.unknown.map(q => `<li><span>${T('aiNotFound', { q })}</span><span class="row-btns"><button type="button" class="btn sm" data-act="aiNewFood" data-q="${esc(q)}">${spr('plus')}<span>${T('aiAddFood')}</span></button>${PREVIEW ? '' : `<button type="button" class="btn sm" data-act="aiOff" data-q="${esc(q)}">${spr('search')}<span>${T('aiSearchOff')}</span></button>`}</span></li>`).join('')}</ul>` : ''}`;
  }

  /* ----- Open Food Facts ----- */
  function fetchJSON(url, ms = 12000) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
    return fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } }).finally(() => clearTimeout(timer));
  }
  function offName(p) {
    const pick = v => (typeof v === 'string' ? v.trim() : v && typeof v === 'object' ? String(v[lang()] || v.ar || v.en || v.main || Object.values(v)[0] || '').trim() : '');
    const first = lang() === 'ar' ? [p.product_name_ar, p.product_name, p.product_name_en] : [p.product_name_en, p.product_name, p.product_name_ar];
    for (const v of [...first, p.generic_name]) { const s = pick(v); if (s) return s; }
    return '';
  }
  function offToFood(p) {
    if (!p || !p.code) return null;
    const n = p.nutriments || {}, g = k => { const v = num(n[k]); return isFinite(v) ? v : NaN; };
    let k = g('energy-kcal_100g');
    if (!isFinite(k)) { const kj = isFinite(g('energy-kj_100g')) ? g('energy-kj_100g') : g('energy_100g'); if (isFinite(kj)) k = kj / 4.184; }
    const pr = g('proteins_100g'), c = g('carbohydrates_100g'), f = g('fat_100g');
    if (!isFinite(k) && !isFinite(pr) && !isFinite(c) && !isFinite(f)) return null;
    const P = isFinite(pr) ? pr : 0, C = isFinite(c) ? c : 0, F = isFinite(f) ? f : 0, name = offName(p);
    if (!name) return null;
    const sq = num(p.serving_quantity);
    return { name: name.slice(0, 80), brand: String(p.brands || '').split(',')[0].trim().replace(/^\w\w:/, '').slice(0, 40), code: String(p.code), amt: 100, unit: 'g', k: round(isFinite(k) ? k : P * 4 + C * 4 + F * 9, 1), p: round(P, 1), f: round(F, 1), c: round(C, 1), serving: sq > 0 && sq < 5000 ? sq : null };
  }
  // Not their old search (cgi/search.pl): it turns away many visitors who have no account there
  async function offQuery(q, where) {
    const words = (q.toLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:[.'’][\p{L}\p{M}\p{N}]+)*/gu) || []).join(' '); // other signs, and a capital AND or OR, are commands there
    if (!words) return [];
    const r = await fetchJSON(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(words + where)}&langs=ar,en&page_size=40&fields=${OFF_FIELDS}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return ((await r.json()).hits || []).map(offToFood).filter(Boolean);
  }
  async function offProduct(code) {
    const r = await fetchJSON(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return j.status === 1 && j.product ? offToFood(Object.assign({}, j.product, { code: j.product.code || j.code || code })) : null;
  }
  function offTab() {
    return `<form class="row-form" data-submit="offSearch" novalidate><label class="field grow"><span class="sr">${T('search')}</span><input id="off-q" type="search" value="${esc(UI.off.q)}" placeholder="${T('offPh')}" data-in="offQ" autocomplete="off"></label><button type="submit" class="btn primary" id="off-go">${spr('search')}<span>${T('offGo')}</span></button></form>
      <button type="button" class="btn wide" id="scan-btn" data-act="scan">${spr('barcode')}<span>${T('offScan')}</span></button>
      <div id="off-res">${offResults()}</div>`;
  }
  function offResults() {
    const o = UI.off;
    if (o.state === 'loading') return `<p class="hint">${T('offLoading')}</p>`;
    if (o.state === 'error') return `<p class="err">${T('offError')}</p>`;
    if (o.state === 'done' && !o.items.length) return `<p class="hint">${T('offNone')}</p>`;
    if (!o.items.length) return `<p class="fine">${T('offIntro')}</p>`;
    return `<ul class="flist">${o.items.map((f, i) => `<li class="fr"><button type="button" class="fr-main" data-act="offPick" data-i="${i}"><span class="fr-t"><b>${esc(f.name)}</b><small>${f.brand ? esc(f.brand) + esc(t('sep')) : ''}${T('per100')}</small></span><span class="fr-k" dir="ltr">${fmt(f.k)}</span></button></li>`).join('')}</ul><p class="fine">${T('offSource')}</p>`;
  }
  async function runOff(q) {
    q = q.trim(); if (!q) return;
    const code = q.replace(/\s/g, '');
    if (/^\d{8,14}$/.test(code)) { lookupBarcode(code); return; }
    UI.off = { q, state: 'loading', items: [] }; refreshAdd();
    try {
      let items = await offQuery(q, ' countries:"en:saudi-arabia"'); // products sold in Saudi Arabia first
      if (!items.length) items = await offQuery(q, '');
      if (UI.off && UI.off.q === q) UI.off = { q, state: 'done', items };
    } catch (e) { if (UI.off && UI.off.q === q) UI.off = { q, state: 'error', items: [] }; }
    refreshAdd();
  }
  function openOffFood(f) {
    const mine = S.foods.find(x => x.code && x.code === f.code);
    if (mine) { openLog({ kind: 'food', ref: mine.id, name: mine.name, photo: null, per: perUnit(mine), qty: mine.amt, unit: mine.unit, type: UI.add.type }); return; }
    openLog({ kind: 'food', ref: null, name: f.name, photo: null, per: perUnit(f), qty: f.serving || 100, unit: 'g', type: UI.add.type, off: f, saveFood: true });
  }

  /* ----- Barcode scanning ----- */
  let scanStream = null, scanTimer = 0, scanOn = false, detectorP = null;
  function getDetector() {
    if (!detectorP) detectorP = (async () => {
      const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
      try {
        if ('BarcodeDetector' in window) {
          const sup = await window.BarcodeDetector.getSupportedFormats(), fm = formats.filter(x => sup.includes(x));
          if (fm.length) return new window.BarcodeDetector({ formats: fm });
        }
      } catch (e) { /* fall through to the polyfill */ }
      try {
        const m = await import(BARCODE_POLYFILL), BD = m.BarcodeDetector || (m.default && m.default.BarcodeDetector);
        if (BD) return new BD({ formats });
      } catch (e) { /* no reader available */ }
      return null;
    })();
    return detectorP;
  }
  function openScan() {
    openSheet(() => `<div class="sh-head"><h2>${T('scanTitle')}</h2>${closeBtn()}</div>
      <div class="scan-box"><video id="scan-v" playsinline muted></video><div class="scan-frame" aria-hidden="true"></div></div>
      <p id="scan-msg" class="scan-msg" role="status">${T('camStarting')}</p><div id="scan-extra"></div>
      <form class="row-form" data-submit="manualCode" novalidate><label class="field grow"><span>${T('barcodeNum')}</span><input id="code-in" name="code" inputmode="numeric" maxlength="14" autocomplete="off"></label><button type="submit" class="btn primary">${T('lookup')}</button></form>`,
    { kind: 'scan', onClose: stopScan, onMount: l => startScan(l) });
  }
  function scanMsg(s, extra = '') {
    const m = document.getElementById('scan-msg'); if (m) m.textContent = s;
    const x = document.getElementById('scan-extra'); if (x) x.innerHTML = extra;
  }
  async function startScan(layer) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { scanMsg(t('camUnavailable')); return; }
    const det = await getDetector();
    if (!det) { scanMsg(t('scanUnsupported')); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); } catch (e) {
      scanMsg(t(e && e.name === 'NotAllowedError' ? 'camDenied' : 'camUnavailable')); return;
    }
    if (!layer.isConnected || !sheets.some(s => s.layer === layer)) { stream.getTracks().forEach(tr => tr.stop()); return; }
    scanStream = stream; scanOn = true;
    const v = layer.querySelector('#scan-v');
    v.srcObject = stream;
    try { await v.play(); } catch (e) { /* frames still arrive */ }
    layer.querySelector('.scan-box').classList.add('live');
    scanMsg(t('scanHint'));
    const tick = async () => {
      if (!scanOn) return;
      try {
        if (v.readyState >= 2) {
          const hit = (await det.detect(v)).map(c => String(c.rawValue || '').trim()).find(c => /^\d{8,14}$/.test(c));
          if (hit) { stopScan(); if (navigator.vibrate) navigator.vibrate(40); lookupBarcode(hit); return; }
        }
      } catch (e) { /* keep scanning */ }
      scanTimer = setTimeout(tick, 180);
    };
    tick();
  }
  function stopScan() {
    scanOn = false; clearTimeout(scanTimer);
    if (scanStream) { scanStream.getTracks().forEach(tr => tr.stop()); scanStream = null; }
  }
  async function lookupBarcode(code) {
    const inScan = () => !!topSheet('scan');
    const mine = S.foods.find(f => f.code === code);
    if (mine) { if (inScan()) closeSheet(); openOffFood(mine); return; }
    if (inScan()) scanMsg(t('lookingUp', { code })); else { UI.off = { q: code, state: 'loading', items: [] }; refreshAdd(); }
    try {
      const f = await offProduct(code);
      if (f) { if (inScan()) closeSheet(); UI.off = { q: code, state: 'done', items: [f] }; refreshAdd(); openOffFood(f); return; }
      if (inScan()) scanMsg(t('notFound', { code })); else { UI.off = { q: code, state: 'done', items: [] }; refreshAdd(); }
    } catch (e) { if (inScan()) scanMsg(t('offError')); else { UI.off = { q: code, state: 'error', items: [] }; refreshAdd(); } }
  }

  /* ----- Log sheet: amount, type, time ----- */
  function openLog(cfg) {
    const e = cfg.entry;
    UI.lg = Object.assign({ type: (UI.add && UI.add.type) || guessType() }, cfg, { qty: fmtIn(cfg.qty), time: hhmm(e ? new Date(e.t) : new Date()) });
    if (e) UI.lg.type = e.type;
    openSheet(renderLog, { kind: 'log' });
  }
  function lgChips(L) { const g = L.unit === 'g' || L.unit === 'ml'; return (g ? [25, 50, 100, 150, 200, 250] : [0.5, 1, 1.5, 2, 3]).map(v => `<button type="button" class="chip${num(L.qty) === v ? ' on' : ''}" data-act="lgSet" data-v="${v}" dir="ltr">${fmt(v, 1)}</button>`).join(''); }
  function renderLog() {
    const L = UI.lg, q = num(L.qty), ok = q > 0, src = photoSrc(L.photo);
    const qtyBlock = L.kind === 'food'
      ? `<div class="field"><span>${T('amount')}</span><span class="input-unit"><input id="lg-qty" inputmode="decimal" autocomplete="off" value="${esc(L.qty)}" data-in="lgQty"><em>${esc(unitLabel(L.unit))}</em></span></div><div class="chips">${lgChips(L)}</div>`
      : `<div class="field"><span>${T('servingsEaten')}</span><div class="stepper"><button type="button" class="icon-btn" data-act="lgStep" data-d="-0.5" aria-label="${T('less')}">${spr('minus')}</button><input id="lg-qty" inputmode="decimal" autocomplete="off" value="${esc(L.qty)}" data-in="lgQty" aria-label="${T('servingsEaten')}"><button type="button" class="icon-btn" data-act="lgStep" data-d="0.5" aria-label="${T('more')}">${spr('plus')}</button></div></div>`;
    return `<div class="sh-head"><h2>${esc(L.name)}</h2>${closeBtn()}</div>
      ${src ? `<div class="photo-banner"><img src="${esc(src)}" alt=""></div>` : ''}
      ${L.off ? `<p class="fine">${L.off.brand ? esc(L.off.brand) + esc(t('sep')) : ''}${T('offSource')}</p>` : ''}
      ${qtyBlock}<div id="lg-prev">${preview(mul(L.per, ok ? q : 0), ok)}</div>
      <div class="field-l">${T('mealType')}</div>${typeChips(L.type, 'lgType')}
      <label class="field"><span>${T('time')}</span><input type="time" id="lg-time" value="${L.time}" data-in="lgTime"></label>
      ${L.off ? `<label class="check"><input type="checkbox" id="lg-savefood" data-ch="lgSaveFood"${L.saveFood ? ' checked' : ''}><span>${T('saveToFoods')}</span></label>` : ''}
      <div class="sh-actions">${L.entry ? `<button type="button" class="btn danger" data-act="deleteEntry" data-id="${esc(L.entry.id)}">${spr('trash')}<span>${T('delete')}</span></button>` : ''}
        <button type="button" class="btn primary grow" id="lg-save" data-act="saveLog"${ok ? '' : ' disabled'}>${L.entry ? T('saveChanges') : T('addTo', { meal: t('type_' + L.type) })}</button></div>`;
  }
  function updateLog() {
    const L = UI.lg, q = num(L.qty), ok = q > 0;
    const p = document.getElementById('lg-prev'); if (p) p.innerHTML = preview(mul(L.per, ok ? q : 0), ok);
    const b = document.getElementById('lg-save'); if (b) b.disabled = !ok;
    document.querySelectorAll('[data-act=lgSet]').forEach(c => c.classList.toggle('on', +c.dataset.v === q));
  }
  function saveLog() {
    const L = UI.lg, q = num(L.qty);
    if (!(q > 0)) return;
    const day = dayGet(UI.date, true), ts = tsFor(UI.date, L.time);
    if (L.entry) {
      const e = day.log.find(x => x.id === L.entry.id);
      if (e) { e.qty = q; e.type = L.type; e.t = ts; }
      save(); closeAll(); render(); toast(t('saved')); return;
    }
    let ref = L.ref || null;
    if (L.off && L.saveFood) {
      const f = L.off, food = { id: 'f_' + uid(), name: f.name, amt: 100, unit: 'g', k: f.k, p: f.p, f: f.f, c: f.c, code: f.code, src: 'off' };
      S.foods.push(food); ref = food.id;
    }
    day.log.push({ id: uid(), t: ts, type: L.type, kind: L.kind, ref, name: L.name, photo: L.photo || null, qty: q, unit: L.unit || null, per: clone(L.per) });
    if (L.kind === 'meal') { const m = mealById(L.ref); if (m) { m.used = (m.used || 0) + 1; m.last = Date.now(); } }
    save(); closeAll(); UI.tab = 'home'; render(); toast(t('added', { meal: t('type_' + L.type) }));
  }
  function deleteEntry(id) {
    const k = UI.date, d = dayGet(k), i = d.log.findIndex(e => e.id === id);
    if (i < 0) return;
    const [e] = d.log.splice(i, 1);
    save(); closeAll(); render();
    toast(t('deleted'), { label: t('undo'), fn: () => { dayGet(k, true).log.splice(i, 0, e); save(); render(); } });
  }

  /* ----- Meal editor ----- */
  function openMealEditor(meal = null, thenLog = false) {
    UI.me = meal
      ? { id: meal.id, name: meal.name, photo: meal.photo || null, photoData: null, photoRemoved: false, type: meal.type || null, mode: meal.mode, items: clone(meal.items || []), manual: Object.fromEntries(['p', 'f', 'c', 'k'].map(k => [k, fmtIn((meal.manual || {})[k])])), servings: fmtIn(meal.servings || 1), thenLog: false }
      : { id: null, name: '', photo: null, photoData: null, photoRemoved: false, type: (UI.add && UI.add.mode === 'log' && UI.add.type) || null, mode: S.foods.length ? 'items' : 'manual', items: [], manual: { p: '', f: '', c: '', k: '' }, servings: '1', thenLog };
    openSheet(renderMealEditor, { kind: 'meal', onMount: l => { if (!meal) l.querySelector('#me-name').focus(); } });
  }
  function meTotals() { const me = UI.me; return me.mode === 'manual' ? valsOf(me.manual) : sum4(me.items.map(it => mul(itemPer(it), num(it.amt) || 0))); }
  function meSummary() {
    const tot = meTotals(), sv = num(UI.me.servings) > 0 ? num(UI.me.servings) : 1, per = mul(tot, 1 / sv);
    return `<div class="sum2"><div><span>${T('wholeMeal')}</span><b dir="ltr">${fmt(tot.k)} kcal</b>${mbadges(tot)}</div><div><span>${T('perServing')}</span><b dir="ltr">${fmt(per.k)} kcal</b>${mbadges(per)}</div></div>`;
  }
  function renderMealEditor() {
    const me = UI.me;
    const items = me.items.map((it, i) => {
      const f = foodById(it.fid), name = f ? f.name : it.snap.name, unit = f ? f.unit : it.snap.unit;
      return `<li class="it"><span class="it-n">${esc(name)}${f ? '' : ` <small>(${T('deletedFood')})</small>`}</span>
        <span class="input-unit it-amt"><input inputmode="decimal" autocomplete="off" value="${esc(it.amt)}" data-in="meAmt" data-i="${i}" aria-label="${T('amount')}"><em>${esc(unitLabel(unit))}</em></span>
        <span class="it-k" dir="ltr" id="me-k-${i}">${fmt(mul(itemPer(it), num(it.amt) || 0).k)}</span>
        <button type="button" class="icon-btn sm" data-act="meDel" data-i="${i}" aria-label="${T('delete')}">${spr('x')}</button></li>`;
    }).join('');
    return `<div class="sh-head"><h2>${T(me.id ? 'editMeal' : 'newMeal')}</h2>${closeBtn()}</div>
      <form class="form" id="meal-form" data-submit="saveMeal" novalidate>${photoPicker('me')}
        <label class="field"><span>${T('mealName')}</span><input id="me-name" maxlength="80" autocomplete="off" value="${esc(me.name)}" placeholder="${T('mealNamePh')}" data-in="meName"></label>
        <div class="field-l">${T('defaultType')}</div>${typeChips(me.type, 'meType', true)}
        ${seg('meMode', [['items', t('fromFoods')], ['manual', t('directValues')]], me.mode, 'tabs')}
        ${me.mode === 'items'
          ? `${me.items.length ? `<ul class="items">${items}</ul>` : `<p class="hint">${T(S.foods.length ? 'noItems' : 'noFoodsYet')}</p>`}
             <button type="button" class="btn" id="me-add" data-act="meAdd">${spr('plus')}<span>${T('addFoodToMeal')}</span></button>`
          : macroInputs('me', me.manual, t('wholeHint'))}
        <label class="field sv-field"><span>${T('servingsCount')}</span><input id="me-sv" inputmode="decimal" autocomplete="off" value="${esc(me.servings)}" data-in="meSv"></label>
        <p class="fine">${T('servingsHint')}</p>
        <div id="me-sum">${meSummary()}</div>
        <p class="err" id="me-err" role="alert"></p>
        <div class="sh-actions">${me.id ? `<button type="button" class="btn danger" data-act="deleteMeal" data-id="${esc(me.id)}">${spr('trash')}<span>${T('delete')}</span></button>` : ''}
          <button type="submit" class="btn primary grow">${T('saveMeal')}</button></div></form>`;
  }
  function refreshMealEditor() { const s = topSheet('meal'); if (s) refreshSheet(s); }

  /* ----- Food editor ----- */
  function openFoodEditor(food = null, then = null, name = '') {
    UI.fe = food
      ? { id: food.id, name: food.name, amt: fmtIn(food.amt), unit: food.unit, p: fmtIn(food.p), f: fmtIn(food.f), c: fmtIn(food.c), k: fmtIn(food.k), then, code: food.code || null }
      : { id: null, name, amt: '100', unit: 'g', p: '', f: '', c: '', k: '', then };
    openSheet(renderFoodEditor, { kind: 'food', onMount: l => { if (!food) l.querySelector(name ? '#fe-p' : '#fe-name').focus(); } });
  }
  function renderFoodEditor() {
    const fe = UI.fe;
    return `<div class="sh-head"><h2>${T(fe.id ? 'editFood' : 'newFood')}</h2>${closeBtn()}</div>
      <form class="form" id="food-form" data-submit="saveFood" novalidate>
        <label class="field"><span>${T('foodName')}</span><input id="fe-name" maxlength="80" autocomplete="off" value="${esc(fe.name)}" placeholder="${T('foodNamePh')}" data-in="feName"></label>
        <div class="field"><span>${T('valuesFor')}</span><div class="g2">
          <input id="fe-amt" inputmode="decimal" autocomplete="off" value="${esc(fe.amt)}" data-in="feAmt" aria-label="${T('amount')}">
          <span class="selw"><select id="fe-unit" data-ch="feUnit" aria-label="${T('unit')}">${UNITS.map(u => `<option value="${u}"${u === fe.unit ? ' selected' : ''}>${esc(unitLabel(u))}</option>`).join('')}</select></span></div></div>
        ${macroInputs('fe', fe, t('labelHint'))}
        <p class="err" id="fe-err" role="alert"></p>
        <div class="sh-actions">${fe.id ? `<button type="button" class="btn danger" data-act="deleteFood" data-id="${esc(fe.id)}">${spr('trash')}<span>${T('delete')}</span></button>` : ''}
          <button type="submit" class="btn primary grow">${T('saveFood')}</button></div></form>`;
  }
  function addItemToMeal(f) {
    if (!UI.me) return;
    UI.me.items.push({ fid: f.id, amt: fmtIn(f.amt), snap: { name: f.name, unit: f.unit, per: perUnit(f) } });
    refreshMealEditor();
  }

  /* ----- Weight ----- */
  function openWeight() {
    const w = weightOf(UI.date), last = latestWeight(UI.date);
    UI.wt = { v: w ? fmtIn(w) : last ? fmtIn(last[1]) : '' };
    openSheet(renderWeight, { kind: 'weight', cls: 'small', onMount: l => { const i = l.querySelector('#wt-in'); if (i) { i.focus(); i.select(); } } });
  }
  function renderWeight() {
    const list = weightDays().slice(-8).reverse(), wk = latestWeight(addDays(UI.date, -7)), now = weightOf(UI.date);
    return `<div class="sh-head"><h2>${T('weight')}</h2>${closeBtn()}</div>
      <form class="row-form" data-submit="saveWeight" novalidate><label class="field grow"><span>${esc(fmtDate(UI.date, true))}</span><span class="input-unit"><input id="wt-in" name="w" inputmode="decimal" autocomplete="off" value="${esc(UI.wt.v)}" placeholder="0.0"><em>kg</em></span></label><button type="submit" class="btn primary" id="wt-save">${T('save')}</button></form>
      <p class="err" id="wt-err" role="alert"></p>
      ${now && wk ? `<p class="fine">${T('weightChange', { d: esc(wChange(wk[1], now)) })}</p>` : ''}
      <h3 class="sub-h">${T('weightLog')}</h3>
      ${list.length ? `<ul class="wlog wt">${list.map(k => `<li>${spr('scale')}<b dir="ltr">${fmt(weightOf(k), 1)} kg</b><span class="muted">${esc(fmtDate(k))}</span><button type="button" class="icon-btn sm" data-act="delWeight" data-k="${k}" aria-label="${T('delete')}">${spr('x')}</button></li>`).join('')}</ul>` : `<p class="hint">${T('noWeight')}</p>`}`;
  }

  /* ----- Weights session ----- */
  // Changes are saved as they happen, so closing the sheet (or the phone locking mid-workout) loses nothing.
  const isBefore = (h, k, ts) => h.k < k || (h.k === k && (h.w.t || 0) < ts);
  const DAY_MUSCLE = { upper: 'chest', lower: 'legs', push: 'chest', pull: 'back', legs: 'legs' };
  const gymCur = () => { const g = UI.gym, d = g && S.days[g.k]; return (d && (d.workouts || []).find(w => w.id === g.id)) || null; };
  function openGym(id) {
    const k = UI.date, d = dayGet(k, true);
    d.workouts = d.workouts || [];
    let w = id ? d.workouts.find(x => x.id === id) : null;
    const isNew = !w;
    if (!w) { // the day, minutes and calories already typed in the quick form come along
      const mins = num(UI.wkMins), kcal = num(UI.wkKcal);
      w = { id: uid(), type: 'gym', t: nowFor(k), mins: mins > 0 ? Math.round(mins) : null, kcal: kcal > 0 ? Math.round(kcal) : null, name: null, day: quickDay(k) || null, ex: [] };
      d.workouts.push(w); save();
      UI.wkMins = ''; UI.wkKcal = ''; UI.wkDay = undefined;
    }
    if (!Array.isArray(w.ex)) w.ex = [];
    UI.gym = { k, id: w.id, isNew, adding: false, g: null, p: null, eq: null, name: '', mine: [] };
    if (isNew && !gymRepeatSource(w)) startAdding(w);
    openSheet(renderGym, { kind: 'gym', cls: 'tall', onClose: gymClosed });
  }
  function startAdding(w) {
    const g = UI.gym; g.adding = true; g.name = ''; g.eq = null;
    if (!g.g && DAY_MUSCLE[w.day]) { g.g = DAY_MUSCLE[w.day]; g.p = MUSCLES[g.g][0]; }
  }
  // Empty set rows and exercises with nothing typed are dropped; a session with nothing in it is removed.
  function gymClosed() {
    const g = UI.gym; UI.gym = null; if (!g) return;
    const d = S.days[g.k], w = d && (d.workouts || []).find(x => x.id === g.id);
    let kept = false;
    if (w) {
      w.ex = (w.ex || []).map(e => Object.assign(e, { sets: validSets(e) })).filter(e => e.sets.length);
      kept = !!(w.ex.length || w.kcal > 0 || w.mins > 0);
      if (!kept) d.workouts = d.workouts.filter(x => x !== w);
    }
    save(); render();
    if (kept && g.isNew) toast(t('gymSaved'));
    setTimeout(() => {
      const b = (kept && document.querySelector(`[data-act=openGym][data-id="${CSS.escape(g.id)}"]`)) || document.getElementById('gym-start');
      if (b && !sheets.length) b.focus({ preventScroll: true });
    }, 0);
  }
  // The latest earlier session on the same split day (or, without a day, the latest session), to copy.
  function gymRepeatSource(w, hist) {
    if ((w.ex || []).length || !UI.gym) return null;
    const k = UI.gym.k;
    return (hist || gymHistory()).find(h => h.w !== w && isBefore(h, k, w.t) && (h.w.day || null) === (w.day || null) && (h.w.ex || []).some(e => validSets(e).length)) || null;
  }
  // What you did the last time you did this exercise, before this session.
  function prevSets(w, e, hist) {
    const key = exKey(e), k = UI.gym.k;
    for (const h of hist || gymHistory()) {
      if (h.w === w || !isBefore(h, k, w.t)) continue;
      const x = (h.w.ex || []).find(y => exKey(y) === key && validSets(y).length);
      if (x) return validSets(x);
    }
    return null;
  }
  // Exercises you've logged before for this muscle, newest first, minus the ones already in this session.
  function myExercises(group, w, hist) {
    const have = new Set((w.ex || []).map(exKey)), seen = new Set(), out = [];
    for (const h of hist || gymHistory()) {
      if (h.w === w) continue;
      for (const e of h.w.ex || []) {
        const key = exKey(e), sets = validSets(e);
        if (e.g !== group || !sets.length || have.has(key) || seen.has(key)) continue;
        seen.add(key); out.push({ e, sets });
      }
      if (out.length >= 12) break;
    }
    return out;
  }
  function renderGym() {
    const g = UI.gym, w = gymCur();
    if (!w) return `<div class="sh-head"><h2>${T('gymTitle')}</h2>${closeBtn()}</div>`;
    const hist = gymHistory(), rep = gymRepeatSource(w, hist);
    const chip = (act, v, label, on) => `<button type="button" class="chip${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="${act}" data-v="${v}">${esc(label)}</button>`;
    const card = e => {
      const prev = prevSets(w, e, hist), ph = (i, f) => (prev && prev[i] && prev[i][f] ? fmtIn(prev[i][f]) : '0');
      return `<article class="gx" id="gx-${esc(e.id)}"><header class="gx-h"><div class="gx-t"><b>${esc(exTitle(e))}</b>${exSub(e) ? `<small>${esc(exSub(e))}</small>` : ''}</div>
          <button type="button" class="icon-btn sm" data-act="gymDelEx" data-id="${esc(e.id)}" aria-label="${T('delExercise')}">${spr('trash')}</button></header>
        ${prev ? `<p class="gx-last">${T('lastTime')} <span dir="ltr">${esc(setsLine(prev))}</span></p>` : ''}
        <div class="gx-row gx-hd" aria-hidden="true"><span></span><span>${T('setWeight')}</span><span>${T('setReps')}</span><span></span></div>
        ${e.sets.map((s, i) => `<div class="gx-row"><span class="gx-n" dir="ltr">${i + 1}</span>
          <input id="gs-${esc(e.id)}-${i}-w" dir="ltr" inputmode="decimal" enterkeyhint="next" autocomplete="off" value="${s.w > 0 ? fmtIn(s.w) : ''}" placeholder="${ph(i, 'w')}" aria-label="${T('setWeightA', { n: i + 1 })}" data-in="gymSet" data-ex="${esc(e.id)}" data-i="${i}" data-f="w">
          <input id="gs-${esc(e.id)}-${i}-r" dir="ltr" inputmode="numeric" enterkeyhint="next" autocomplete="off" value="${s.r > 0 ? s.r : ''}" placeholder="${ph(i, 'r')}" aria-label="${T('setRepsA', { n: i + 1 })}" data-in="gymSet" data-ex="${esc(e.id)}" data-i="${i}" data-f="r">
          <button type="button" class="icon-btn sm" data-act="gymDelSet" data-ex="${esc(e.id)}" data-i="${i}" aria-label="${T('delSet', { n: i + 1 })}">${spr('x')}</button></div>`).join('')}
        <button type="button" class="btn sm gx-more" data-act="gymAddSet" data-id="${esc(e.id)}">${spr('plus')}<span>${T('addSet')}</span></button></article>`;
    };
    let add;
    if (!g.adding) add = `<button type="button" class="btn wide gx-open" id="gym-add" data-act="gymAddOpen">${spr('plus')}<span>${T('addExercise')}</span></button>`;
    else {
      const mine = g.g ? myExercises(g.g, w, hist) : [];
      g.mine = mine;
      add = `<section class="gx-add" id="gx-add" aria-label="${T('addExercise')}"><h3>${T('addExercise')}</h3>
        <div class="field"><span>${T('muscle')}</span><div class="chips grid3 gx-c" role="radiogroup" aria-label="${T('muscle')}">${Object.keys(MUSCLES).map(m => chip('gymG', m, t('mg_' + m), g.g === m)).join('')}</div></div>
        ${!g.g ? `<p class="fine">${T('pickMuscle')}</p>` : `${mine.length ? `<div class="field"><span>${T('myExercises')}</span><div class="gx-mine">${mine.map((x, i) => `<button type="button" class="gx-pick" data-act="gymPick" data-i="${i}"><span class="gx-t"><b>${esc(exTitle(x.e))}</b>${exSub(x.e) ? `<small>${esc(exSub(x.e))}</small>` : ''}<small class="gx-pl" dir="ltr">${esc(setsLine(x.sets))}</small></span>${spr('plus')}</button>`).join('')}</div></div>
          <p class="gx-sub">${T('newExercise')}</p>` : ''}
          ${MUSCLES[g.g].length > 1 ? `<div class="field"><span>${T('musclePart')}</span><div class="chips wrap gx-c" role="radiogroup" aria-label="${T('musclePart')}">${MUSCLES[g.g].map(p => chip('gymP', p, partLabel(g.g, p), g.p === p)).join('')}</div></div>` : ''}
          <div class="field"><span>${T('equipment')}</span><div class="chips grid3 gx-c" role="radiogroup" aria-label="${T('equipment')}">${EQUIP.map(q => chip('gymEq', q, t('eq_' + q), g.eq === q)).join('')}</div></div>
          <label class="field"><span>${T('exName')}</span><input id="gx-name" maxlength="40" autocomplete="off" enterkeyhint="done" value="${esc(g.name)}" placeholder="${T('exNamePh')}" data-in="gymExName"></label>`}
        <div class="sh-actions"><button type="button" class="btn grow" data-act="gymAddCancel">${T('cancel')}</button><button type="button" class="btn primary grow" id="gx-add-do" data-act="gymAddEx"${g.g ? '' : ' disabled'}>${T('addExerciseDo')}</button></div></section>`;
    }
    const repN = rep ? rep.w.ex.filter(e => validSets(e).length).length : 0;
    return `<div class="sh-head"><h2>${T('gymTitle')}</h2>${closeBtn()}</div>
      <p class="ci-range">${esc(relDay(g.k))}${esc(t('sep'))}${esc(fmtDate(g.k))}</p>
      <div class="field"><span>${T('splitDay')}</span><div class="chips grid4 gx-c" role="radiogroup" aria-label="${T('splitDay')}">${SPLIT.map(v => chip('gymDay', v, t('day_' + v), w.day === v)).join('')}</div></div>
      ${rep ? `<button type="button" class="btn wide gx-rep" id="gym-repeat" data-act="gymRepeat">${spr('copy')}<span class="gx-t"><b>${w.day ? T('gymRepeat', { day: t('day_' + w.day) }) : T('gymRepeatAny')}</b><small>${T('gymRepeatSub', { n: tn('n_ex', repN), date: fmtDate(rep.k, true) })}</small></span></button>` : ''}
      <h3 class="sub-h gx-h3">${T('exercisesTitle')}${w.ex.length ? `<span class="count" dir="ltr">${w.ex.length}</span>` : ''}</h3>
      ${w.ex.map(card).join('')}${add}
      <h3 class="sub-h">${T('gymMeta')}</h3>
      <div class="g2"><label class="field"><span>${T('minutes')}</span><input id="gym-mins" inputmode="numeric" autocomplete="off" value="${w.mins > 0 ? w.mins : ''}" placeholder="${T('optional')}" data-in="gymMeta" data-k="mins"></label>
        <label class="field"><span>${T('kcalBurnedLabel')}</span><input id="gym-kcal" inputmode="numeric" autocomplete="off" value="${w.kcal > 0 ? w.kcal : ''}" placeholder="${T('optional')}" data-in="gymMeta" data-k="kcal"></label></div>
      <p class="fine">${T('gymMetaNote')}</p>
      <div class="sh-actions"><button type="button" class="btn primary grow" id="gym-done" data-act="gymDone">${T('gymDone')}</button></div>`;
  }
  // Re-renders the sheet and puts focus back on the same control (by id, or by what it does).
  function focusKey(el) {
    if (!el || !el.dataset) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    if (!el.dataset.act) return null;
    return ['act', 'v', 'id', 'ex', 'i'].filter(k => el.dataset[k] != null).map(k => `[data-${k}="${CSS.escape(el.dataset[k])}"]`).join('');
  }
  function refreshGym(focusSel) {
    const s = topSheet('gym'); if (!s) return;
    const a = document.activeElement, sel = focusSel || (a && s.layer.contains(a) ? focusKey(a) : null);
    refreshSheet(s);
    const el = sel && s.layer.querySelector(sel);
    if (el && !el.disabled) el.focus({ preventScroll: true });
  }
  function addExercise(w, src, fallback) {
    const e = { id: uid(), g: src.g, p: src.p, eq: src.eq || null, name: src.name || null, sets: [] };
    const prev = prevSets(w, e) || fallback;
    e.sets = prev && prev.length ? prev.map(s => ({ w: s.w || null, r: s.r || null })) : [{ w: null, r: null }];
    w.ex.push(e);
    Object.assign(UI.gym, { adding: false, name: '', eq: null });
    save(); refreshGym(`[data-act=gymAddSet][data-id="${CSS.escape(e.id)}"]`);
    const c = document.getElementById('gx-' + e.id);
    if (c) { c.scrollIntoView({ block: 'nearest' }); if (!prev) { const i = c.querySelector('input'); if (i) i.focus({ preventScroll: true }); } }
  }

  /* ----- Weekly check-in ----- */
  function openCheckin(ws) {
    const c = S.weeks[ws] || {};
    UI.ci = { ws, r: c.r || 0, eat: c.eat || 0, train: c.train || 0, sleep: c.sleep || 0, note: c.note || '' };
    openSheet(renderCheckin, { kind: 'ci' });
  }
  const rateWord = r => t(r >= 10 ? 'r10' : r >= 8 ? 'r8' : r >= 6 ? 'r6' : r >= 4 ? 'r4' : 'r1');
  function renderCheckin() {
    const c = UI.ci, days = weekDays(c.ws), st = stats(days), g = goals();
    const dots = (k, label) => `<div class="sub"><span>${T(label)}</span><div class="sdots" role="radiogroup" aria-label="${T(label)}">${[1, 2, 3, 4, 5].map(v => `<button type="button" class="sdot${c[k] >= v ? ' on' : ''}" role="radio" aria-checked="${c[k] === v}" data-act="ciSub" data-k="${k}" data-v="${v}" aria-label="${v}"></button>`).join('')}</div></div>`;
    return `<div class="sh-head"><h2>${T('weekRating')}</h2>${closeBtn()}</div>
      <p class="ci-range">${esc(fmtRange(days[0], days[6]))}</p>
      <div class="ci-sum">${kpi(T('avgCalories'), st.avg ? fmt(st.avg.k) : '–', st.avg && g.k ? T('pctGoal', { n: fmt(st.avg.k / g.k * 100) }) : '', 'k')}${kpi(T('avgProtein'), st.avg ? fmt(st.avg.p) + 'g' : '–', '', 'p')}${kpi(T('weight'), st.wLast != null ? fmt(st.wLast, 1) + ' kg' : '–', '', 'wt')}</div>
      <div class="field-l">${T('overall')} <b id="ci-word">${c.r ? `${c.r}/10${esc(t('sep'))}${esc(rateWord(c.r))}` : ''}</b></div>
      <div class="rate" role="radiogroup" aria-label="${T('overall')}">${Array.from({ length: 10 }, (_, i) => i + 1).map(v => `<button type="button" class="rc${c.r >= v ? ' on' : ''}" role="radio" aria-checked="${c.r === v}" data-act="ciR" data-v="${v}">${v}</button>`).join('')}</div>
      ${dots('eat', 'ciEat')}${dots('train', 'ciTrain')}${dots('sleep', 'ciSleep')}
      <label class="field"><span>${T('notes')}</span><textarea id="ci-note" rows="4" maxlength="2000" placeholder="${T('notesPh')}" data-in="ciNote">${esc(c.note)}</textarea></label>
      <div class="sh-actions">${S.weeks[c.ws] ? `<button type="button" class="btn danger" data-act="ciClear">${spr('trash')}<span>${T('clear')}</span></button>` : ''}
        <button type="button" class="btn primary grow" id="ci-save" data-act="ciSave">${T('saveRating')}</button></div>`;
  }

  /* ----- Goal calculator (optional helper) ----- */
  function calcTargets() {
    const p = S.profile, w = +p.weight, h = +p.height, a = +p.age;
    if (!(w >= 25 && w <= 350 && h >= 100 && h <= 250 && a >= 13 && a <= 100)) return null;
    const bmr = 10 * w + 6.25 * h - 5 * a + (p.sex === 'female' ? -161 : 5), tdee = bmr * (+p.activity || 1.2);
    let kcal = tdee + (p.goal === 'lose' ? -p.rate * 1100 : p.goal === 'gain' ? p.rate * 1100 : 0);
    if (p.goal === 'lose') kcal = Math.max(kcal, Math.min(tdee, p.sex === 'female' ? 1200 : 1500));
    const P = Math.round(w * UI.calc.ppk), F = Math.round(kcal * UI.calc.fat / 100 / 9), C = Math.max(0, Math.round((kcal - P * 4 - F * 9) / 4));
    return { bmr, tdee, p: P, f: F, c: C, k: P * 4 + C * 4 + F * 9 };
  }
  function renderCalc() {
    const p = S.profile, r = calcTargets();
    const nf = (k, unit) => `<label class="field"><span>${T(k)}</span><span class="input-unit"><input id="pf-${k}" inputmode="decimal" autocomplete="off" value="${fmtIn(p[k])}" data-in="prof" data-k="${k}"><em>${unit}</em></span></label>`;
    return `<div class="sh-head"><h2>${T('calcHelper')}</h2>${closeBtn()}</div><p class="fine">${T('calcIntro')}</p>
      <div class="field"><span>${T('sex')}</span>${seg('profSeg', [['male', t('male')], ['female', t('female')]], p.sex)}</div>
      <div class="g3">${nf('age', t('years'))}${nf('height', 'cm')}${nf('weight', 'kg')}</div>
      <label class="field"><span>${T('activity')}</span><span class="selw"><select id="pf-activity" data-ch="prof" data-k="activity">${ACTIVITY.map((x, i) => `<option value="${x}"${+p.activity === x ? ' selected' : ''}>${T('act_' + (i + 1))}</option>`).join('')}</select></span></label>
      <div class="field"><span>${T('goal')}</span>${seg('goalSeg', [['lose', t('goal_lose')], ['maintain', t('goal_maintain')], ['gain', t('goal_gain')]], p.goal, 'full')}</div>
      ${p.goal !== 'maintain' ? `<label class="field"><span>${T('rate')}</span><span class="selw"><select id="pf-rate" data-ch="prof" data-k="rate">${[0.25, 0.5, 0.75, 1].map(x => `<option value="${x}"${+p.rate === x ? ' selected' : ''}>${T('rateOpt', { n: x })}</option>`).join('')}</select></span></label>` : ''}
      <div class="field"><span>${T('proteinPerKg')}</span>${seg('ppk', [1.6, 1.8, 2, 2.2].map(v => [String(v), fmt(v, 1) + ' g/kg']), String(UI.calc.ppk))}</div>
      <div class="field"><span>${T('fatShare')}</span>${seg('fatPct', [20, 25, 30, 35].map(v => [String(v), v + '%']), String(UI.calc.fat))}</div>
      <div id="calc-out">${calcOut(r)}</div>`;
  }
  function calcOut(r) {
    if (!r) return `<p class="err" role="alert">${T('invalidProfile')}</p>`;
    return `<div class="calc-res"><div class="prev-k" dir="ltr"><b id="calc-k">${fmt(r.k)}</b> kcal</div>${mbadges(r)}
      <p class="fine">${T('calcBasis', { bmr: fmt(r.bmr), tdee: fmt(r.tdee) })}</p>
      <button type="button" class="btn primary" id="calc-use" data-act="calcUse">${spr('check')}<span>${T('useTargets')}</span></button></div>`;
  }

  /* ----- Import ----- */
  function openImport() {
    openSheet(() => `<div class="sh-head"><h2>${T('importData')}</h2>${closeBtn()}</div><p>${T('importBody')}</p>
      <label class="btn file-btn">${spr('upload')}<span>${T('chooseFile')}</span><input type="file" id="imp-file" accept="application/json,.json" data-ch="impFile"></label>
      <label class="field"><span>${T('importPaste')}</span><textarea id="imp-text" rows="5" dir="ltr" spellcheck="false"></textarea></label>
      <p class="err" id="imp-err" role="alert"></p>
      <div class="sh-actions"><button type="button" class="btn primary grow" id="imp-do" data-act="doImport">${T('importDo')}</button></div>`, { kind: 'import' });
  }
  async function doImport(txt) {
    try {
      const d = JSON.parse(txt);
      if (!d || typeof d !== 'object' || !d.settings || !d.days) throw new Error('bad');
      const photos = d.photos && typeof d.photos === 'object' ? d.photos : {};
      delete d.photos;
      const keepAI = S.settings.ai, tour = S.demo;
      S = migrate(d); S.onboarded = true; S.demo = !!(tour && S.demo); // a backup made during the tour is no tour here
      if (!S.settings.ai.key && keepAI) S.settings.ai = keepAI; // backups never carry the AI key
      save();
      for (const [k, v] of Object.entries(photos)) {
        if (typeof v !== 'string' || !v.startsWith('data:image/')) continue;
        await setPhoto(k, v);
        try { await idbDo('readwrite', st => st.put(v, k)); } catch (e) { /* kept in memory */ }
      }
      closeAll(); UI.tab = 'home'; UI.date = todayKey(); render(); toast(t('importDone'));
    } catch (e) { const el = document.getElementById('imp-err'); if (el) el.textContent = t('importBad'); }
  }
  const backupJSON = () => { const o = clone(S); o.settings.ai = Object.assign({}, o.settings.ai, { key: '' }); o.photos = Object.fromEntries(myPhotos()); return JSON.stringify(o); };
  const BACKUP_KEY = 'qoot:lastBackup'; // the last backup, or the last "later": the nudge waits a week after either
  const backedUp = () => { try { localStorage.setItem(BACKUP_KEY, String(Date.now())); } catch (e) { /* ignore */ } };
  const lastBackup = () => { try { return +localStorage.getItem(BACKUP_KEY) || 0; } catch (e) { return 0; } };

  /* ================= A copy in your Claude account (the Claude link only) ================= */
  // Browser storage on the Claude link can be wiped, so a signed-in person's data is also kept in their own
  // private space of this artifact's database (data/users/<id>/), as documents small enough to store:
  // settings, foods, meals, and each half month of days. The browser copy stays the one the app reads, so it
  // opens at once and works offline; the account copy brings it all back after a wipe and carries it to
  // another device. Photos stay in this browser, and the AI key never leaves it. Only the link's owner (and
  // people it is shared with as editors) may write there; everyone else keeps their data in the browser,
  // and backups are their safety net.
  const CLOUD_KEY = 'qoot:cloud';
  let DL = null; // the Claude link's way to save a file
  const real = () => S.onboarded && !S.demo; // demo data and a half-done setup are never sent
  const chunkId = k => `d${k.slice(0, 7)}${+k.slice(8) <= 15 ? 'a' : 'b'}`;
  const isDayChunk = id => /^d\d{4}-\d{2}[ab]$/.test(id);
  function chunksOf(s) {
    const meta = {};
    for (const k of Object.keys(s)) if (k !== 'days' && k !== 'foods' && k !== 'meals') meta[k] = s[k];
    meta.settings = Object.assign({}, s.settings, { ai: Object.assign({}, s.settings.ai, { key: '' }) });
    delete meta.conflicts; delete meta._sync;
    const out = { meta, foods: { items: s.foods }, meals: { items: s.meals }, conflicts: { items: s.conflicts || [] } };
    for (const k of Object.keys(s.days).sort()) { const id = chunkId(k); (out[id] = out[id] || { days: {} }).days[k] = s.days[k]; }
    return out;
  }
  function fromChunks(ch) {
    const s = Object.assign({}, ch.meta || {});
    s.foods = (ch.foods && ch.foods.items) || []; s.meals = (ch.meals && ch.meals.items) || []; s.conflicts = (ch.conflicts && ch.conflicts.items) || []; s.days = {};
    for (const id of Object.keys(ch)) if (isDayChunk(id) && ch[id] && ch[id].days) Object.assign(s.days, ch[id].days);
    return s;
  }
  // `rec`, kept with the data, is what the account had when last seen: for each document its version `r` and an
  // index of its units. Whatever differs from it is waiting to be sent, so nothing has to be remembered
  // separately and nothing is forgotten when the app is closed, offline or halfway through.
  const recLoad = uid => {
    if (CL.rec && CL.rec.uid === uid) return CL.rec;
    const rec = { uid, docs: {}, wipe: false };
    // From 2.7.0: which documents were waiting, and when each was last sent (no index of what was in it).
    let old = null; try { old = JSON.parse(localStorage.getItem(CLOUD_KEY) || 'null'); } catch (e) { /* start over */ }
    if (old && old.uid === uid && real()) {
      const now = chunksOf(S);
      for (const id of Object.keys(old.base || {})) rec.docs[id] = { r: null, u: old.base[id], ix: (old.dirty || []).includes(id) ? null : SYNC.index(SYNC.split(id, now[id])) };
      rec.wipe = !!old.wipe;
    }
    return rec;
  };
  const revNo = r => parseInt(r, 10) || 0;
  const IX = new Map(); // indexes by document text: most documents don't change between saves
  function indexOf(id, ch) {
    const json = JSON.stringify(ch || null), had = IX.get(id); if (had && had.json === json) return had.ix;
    const ix = SYNC.index(SYNC.split(id, ch)); IX.set(id, { json, ix }); return ix;
  }
  // An unanswered write can have changed the account even when a subsequent deletion
  // puts the local index back exactly where it started.
  function pendingDocs() {
    const rec = CL.rec; if (!rec || !real()) return [];
    const now = chunksOf(S);
    return [...new Set([...Object.keys(now), ...Object.keys(rec.docs)])].filter(id => {
      const d = rec.docs[id];
      if (!d) return Object.keys(indexOf(id, now[id])).length > 0 || id === 'foods' || id === 'meals';
      return !!d.sent || !d.ix || !SYNC.sameIndex(indexOf(id, now[id]), d.ix);
    });
  }
  // Something here that the account lacks: changes, or that all was erased.
  const unsent = () => (CL.rec ? CL.rec.wipe || pendingDocs().length > 0 : real());
  // A document as this version of the app would hold it, so an older shape isn't taken for a change.
  const canon = (id, data) => chunksOf(migrate(fromChunks({ [id]: data })))[id];
  // Merges another version of a document into S, in place: open forms keep pointing at the same records.
  function mergeDoc(id, base, theirs) {
    const mine = SYNC.split(id, chunksOf(S)[id]), m = SYNC.merge(id, base, mine, theirs);
    m.conflicts = clone(m.conflicts); // copies: putUnits changes the records in place
    const changed = !SYNC.sameIndex(SYNC.index(m.units), SYNC.index(mine)); if (changed) putUnits(id, mine, m.units);
    for (const c of m.conflicts) {
      const e = { doc: id, path: c.path, mine: c.mine }; e.id = 'c' + SYNC.print([e, c.mine == null ? c.kept : 0]); // the same conflict met twice is one
      if (!S.conflicts.some(x => x.id === e.id)) S.conflicts.push(e);
    }
    return { changed: changed || m.conflicts.length > 0, conflicts: m.conflicts.length };
  }
  function putUnits(id, was, units) {
    const fill = (o, v) => { for (const k of Object.keys(o)) if (!(k in v)) delete o[k]; return Object.assign(o, clone(v)); };
    const list = (arr, at) => { // keeps the order and the objects already there
      const want = Object.keys(units).filter(k => k.startsWith(at)), here = new Map(arr.map(x => [at + x.id, x]));
      const full = k => (at === 'i/' ? Object.assign({}, units[k], units['n/' + k.slice(2)] || (id === 'meals' ? { used: 0, last: 0 } : null)) : units[k]);
      arr.splice(0, arr.length, ...want.map(k => (here.has(k) && units[k] === was[k] && !(id !== 'conflicts' && at === 'i/') ? here.get(k) : fill(here.get(k) || {}, full(k)))));
    };
    if (id === 'meta') {
      const def = defaultState();
      for (const k of new Set([...Object.keys(was), ...Object.keys(units)])) {
        const i = k.indexOf('/'), g = k.slice(0, i), f = k.slice(i + 1), box = g === 'x' ? S : S[g], d = g === 'x' ? def[f] : def[g][f];
        if (k in units) box[f] = k === 'settings/ai' ? Object.assign({}, units[k], { key: S.settings.ai.key }) : clone(units[k]); else if (k === 'settings/lang') continue; /* all erased: the language stays */ else if (d !== undefined) box[f] = d; else delete box[f];
      }
    } else if (id[0] === 'd') {
      const days = new Set([...Object.keys(was), ...Object.keys(units)].map(k => k.slice(0, 10)));
      for (const k of days) {
        const d = dayGet(k, true); SYNC.LISTS.forEach(f => list(d[f] = d[f] || [], k + '/' + f + '/'));
        for (const p of new Set([...Object.keys(was), ...Object.keys(units)])) if (p.startsWith(k) && p.indexOf('/', 11) < 0) d[p.slice(11)] = p in units ? units[p] : null;
      }
    } else list(S[id], 'i/');
  }
  // Everything in the account, as the store confirms it (not a copy cached from an earlier visit).
  function readAll() {
    return new Promise((res, rej) => {
      let done = false, unsub = null;
      const fin = (f, v) => { if (done) return; done = true; clearTimeout(tm); if (unsub) unsub(); f(v); };
      const tm = SERVER ? 0 : setTimeout(() => fin(rej, { code: 'timeout' }), 15000); // from the server it comes in parts, each with a limit of its own
      try { unsub = CL.col.onSnapshot(s => { if (!s.metadata || !s.metadata.fromCache) fin(res, s); }, e => fin(rej, e)); } catch (e) { fin(rej, e); }
      if (done && unsub) unsub();
    });
  }
  async function cloudStart() {
    if (CL.state === 'none') return;
    if (SERVER) return serverStart();
    window.claude.use('downloads').then(d => { DL = d || null; }).catch(() => { DL = null; });
    let db = null, uid = null;
    try {
      const [d, u] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      db = d || null; uid = u && typeof u.id === 'function' ? await u.id() : null;
    } catch (e) { db = null; }
    // No database on this link (a public link has none), or one but nobody signed in to keep it for.
    if (!db || !uid) { CL.state = 'local'; CL.why = db ? 'signedOut' : 'off'; cloudPaint(); return; }
    CL.uid = uid; CL.col = db.collection('data/users/' + uid); CL.rec = recLoad(uid);
    await cloudSync();
  }
  // Read the account, merge it with this browser, then send what this browser has that the account lacks.
  async function cloudSync() {
    const col = CL.col, rec = CL.rec, moved = () => CL.rec !== rec || !CL.uid; let snap, at, sentAt; // moved: someone else signed in meanwhile
    const read = () => {
      at = {}; sentAt = {};
      for (const [id, d] of Object.entries(rec.docs)) { at[id] = d.r; sentAt[id] = d.sent; }
      return readAll();
    };
    if (!rec || !CL.uid) return;
    if (CL.busy === rec) { CL.again = true; return; }
    CL.busy = rec; CL.again = false; let all = CL.wipeAll === rec; CL.wipeAll = null;
    try {
      snap = await read(); if (moved()) return;
      while (rec.wipe) { // everything was erased here: erase it there before anything else, except what others saved since
        for (const d of snap.docs) { const b = d.data() || {}; if (!b.gone && (all || knownHere(rec.docs[d.id], b))) { await col.doc(d.id).delete(b.r); if (moved()) return; delete rec.docs[d.id]; } }
        rec.wipe = all = false; disk.write();
        snap = await read(); if (moved()) return;
      }
    } catch (e) { if (!moved()) cloudFail(e); return; } finally { cloudFree(rec); }
    if (sheets.length && CL.merged) { CL.later = true; return; } // someone is typing: once they're done
    const remote = {};
    snap.docs.forEach(d => { const b = d.exists && d.data(); if (b && (b.gone || (b.data && typeof b.data === 'object'))) remote[d.id] = { r: b.r || String(b.u), u: b.u, w: b.w, data: b.data, gone: !!b.gone }; else if (b && b.same) remote[d.id] = { r: b.r, same: true }; });
    // Include writes recorded while the response was in flight before choosing the merge base.
    if (!disk.refresh()) return;
    // What another tab brought during the read may be newer than what was read: left for the next read.
    const newer = Object.keys(rec.docs).filter(id => (rec.docs[id].r !== at[id] && rec.docs[id].r !== (remote[id] || {}).r) || (rec.docs[id].sent && rec.docs[id].sent !== sentAt[id]));
    newer.forEach(id => { remote[id] = { same: true }; }); if (newer.length) setTimeout(cloudSync, 0);
    const late = CL.late; CL.late = false; cloudMerge(remote, true); if (late) { if (sheets.length) CL.renderLater = true; else render(); }
    CL.merged = true; CL.load = false; CL.state = 'on'; CL.why = ''; CL.tries = 0; CL.readAt = Date.now();
    cloudPaint(); cloudFlush();
  }
  // The end of a read or a save. A sync asked for meanwhile gets its turn; `busy` holds whose turn it is, so
  // one that hangs never keeps the next person waiting.
  function cloudFree(rec) { if (CL.busy !== rec) return; CL.busy = null; if (CL.again) { CL.again = false; setTimeout(cloudSync, 0); } }
  // The account's version is the one this device last saw, or its own save whose answer was lost.
  const knownHere = (known, b) => !!known && (known.r === (b.r || String(b.u)) || (SYNC.attempts(known.sent).some(a => (b.w || []).slice(-1)[0] === a.w)));
  // `all`: these are all the account's documents. One we knew of and that isn't there, with no mark that it was
  // deleted, was lost by the server: it's sent again, not deleted here.
  function cloudMerge(remote, all) {
    if (S.demo) { if (!Object.keys(remote).some(id => remote[id].data)) return; S = defaultState(); } // the account's own data instead of the tour
    const rec = CL.rec, before = real(), meta = before ? clone(chunksOf(S).meta) : null; let took = false, found = 0;
    for (const id of new Set([...Object.keys(remote), ...(all ? Object.keys(rec.docs) : [])])) {
      const there = remote[id], known = rec.docs[id];
      // An unchanged read cannot tell whether another tab's PUT is still in flight.
      if (!there) { if (!(known?.sent && known.r == null)) delete rec.docs[id]; continue; }
      if (known && known.ix && known.r === there.r) continue;
      if (there.same) continue; // another tab moved on meanwhile: the next read brings it
      const units = there.gone ? {} : SYNC.split(id, canon(id, there.data)), ix = SYNC.index(units);
      const base = !known || revNo(there.r) < revNo(known.r) ? null /* the server was put back to an earlier day: what is newer here is not a deletion there */ : known.r == null && known.u === there.u ? ix : SYNC.landed(known.ix, known.sent, ix, there.w); // from 2.7.0: unchanged there since, so all that differs changed here
      const m = before || (known && known.ix && id !== 'meta') ? mergeDoc(id, base, units) : (putUnits(id, SYNC.split(id, chunksOf(S)[id]), units), { changed: true, conflicts: 0 });
      took = took || m.changed; found += m.conflicts; rec.docs[id] = { r: there.r, ix };
    }
    // Erased from another device while this one still has something new: that is kept, and so are its settings.
    if (before && !S.onboarded && Object.keys(chunksOf(S)).some(id => id !== 'meta' && Object.keys(indexOf(id, chunksOf(S)[id])).length)) putUnits('meta', SYNC.split('meta', chunksOf(S).meta), SYNC.split('meta', meta));
    disk.write(); try { localStorage.removeItem(CLOUD_KEY); } catch (e) { /* ignore */ }
    if (!took) return;
    scheduleRemind();
    if (!before && S.onboarded) { UI.tab = 'home'; UI.date = todayKey(); }
    if (S.onboarded) setTimeout(() => toast(t(found ? 'conflictFound' : before ? 'cloudUpdated' : 'cloudBack')), 50);
    if (!sheets.length) render(); else CL.renderLater = true;
  }
  // After each save: send what changed a moment later.
  function cloudNote() {
    if (!CL.rec || !real()) return;
    CL.skip.clear();
    if (CL.state === 'on' && CL.merged) { clearTimeout(CL.timer); CL.timer = setTimeout(cloudFlush, 1500); }
    else if (CL.state === 'fail' && CL.why === 'retry' && !CL.retry) cloudAgain();
  }
  async function cloudFlush() {
    if (CL.state !== 'on' || !CL.merged || CL.busy === CL.rec || !real()) return;
    CL.busy = CL.rec; const col = CL.col, rec = CL.rec, moved = () => CL.rec !== rec || !CL.uid, met = {}; let id;
    try {
      while (CL.state === 'on' && CL.merged && real() && !moved() && disk.refresh() && (id = pendingDocs().find(x => !CL.skip.has(x)))) {
        const ch = chunksOf(S)[id], ix = indexOf(id, ch), known = CL.rec.docs[id], base = known ? known.r : null, json = JSON.stringify(ch || null);
        if (json.length > 250000) { CL.why = 'tooBig'; CL.skip.add(id); continue; } // over a document's size: kept here only
        try {
          const w = disk.tab + '-' + ++disk.n;
          CL.rec.docs[id] = Object.assign({ r: null, ix: {} }, known, { sent: SYNC.remember({ w, ix }, known && known.sent) }); disk.write();
          if (CL.rec.docs[id].r !== base) continue;
          const u = Date.now(), done = Object.keys(ix).length || ['meta', 'foods', 'meals'].includes(id) ? await col.doc(id).set(Object.assign({ v: 1, u, data: JSON.parse(json) }, SERVER ? { base, w } : null)) : await col.doc(id).delete(base, w);
          if (moved()) return; if (SERVER && !(done && done.ok)) throw { code: 'offline' }; // cut short: look before sending again
          if (CL.rec.docs[id]?.r !== base) continue;
          CL.rec.docs[id] = { r: (done && done.r) || String(u), ix }; disk.write(); CL.last = Date.now();
        } catch (e) {
          if (e.code !== 'conflict' || moved()) throw e;
          if (!CL.merged) break; // all erased here meanwhile: the next sync looks at what's there
          if ((met[id] = (met[id] || 0) + 1) > 5) throw { code: 'retry' }; // others keep saving it: give them a moment
          if (!disk.refresh()) return;
          if ((CL.rec.docs[id] || {}).r !== base) continue; // another tab brought a newer version meanwhile
          if (!e.doc) { delete CL.rec.docs[id]; continue; } // the server lost it: send it as new
          if (sheets.length) { CL.later = true; break; }
          cloudMerge({ [id]: e.doc }, false); // changed there meanwhile: merge, then send again
        }
      }
    } catch (e) { if (!moved()) cloudFail(e); }
    finally { cloudFree(rec); cloudPaint(); }
  }
  // Merges that waited for an open form, and other tabs' saves.
  function syncLater() {
    if (sheets.length) { CL.later = true; return; }
    const again = CL.later; CL.later = false;
    let now = null; try { now = localStorage.getItem(STORE_KEY); } catch (e) { /* storage blocked */ }
    if (now && disk.raw && now !== disk.raw) { if (!disk.absorb(now)) return false; if (disk.extra) save(); if (disk.news) render(); } // writing only then: two tabs never answer each other forever
    if (again && ['on', 'wait'].includes(CL.state)) cloudSync(); // wait: it was put off while reconnecting
  }
  function cloudAgain() {
    clearTimeout(CL.retry); CL.retry = 0;
    if (CL.state !== 'fail' || CL.why !== 'retry') return;
    // A write whose answer never came may have arrived: look before sending anything else, or its name is lost.
    if (CL.merged && !Object.values(CL.rec.docs).some(d => d.sent)) { CL.state = 'on'; cloudFlush(); } else { CL.state = 'wait'; cloudSync(); cloudPaint(); }
  }
  function cloudFail(e) {
    const code = e && e.code;
    if (SERVER && code === 'signedOut') { sessionEnded(); return; }
    if (['invalid_argument', 'not_granted', 'capability_disabled', 'capability_removed', 'revoked'].includes(code)) { CL.state = 'local'; CL.why = code === 'invalid_argument' ? 'noWrite' : 'off'; }
    else if (code === 'quota_exceeded') { CL.state = 'fail'; CL.why = 'full'; }
    else { // offline or busy: again in 5 s, 10 s, 20 s… up to 5 min, eight times; then when back online, reopened, or something is saved
      CL.state = 'fail'; CL.why = 'retry'; clearTimeout(CL.retry); CL.retry = 0;
      if (CL.tries < 8) CL.retry = setTimeout(cloudAgain, Math.min(300000, 5000 * 2 ** CL.tries++) * (0.8 + Math.random() * 0.4));
    }
    cloudPaint();
  }
  // Someone else signs in here while this person's changes wait to be sent: they're set aside under that
  // account only, and come back when it signs in on this device again.
  const HELD_KEY = 'qoot:held';
  function holdFor(uid) {
    if (!uid) return false;
    try { if (localStorage.getItem(GONE_KEY) === uid) return true; const all = JSON.parse(localStorage.getItem(HELD_KEY) || '{}'); if (all[uid]) { const ch = chunksOf(migrate(JSON.parse(all[uid]))); for (const id of Object.keys(ch)) mergeDoc(id, null, SYNC.split(id, ch[id])); } all[uid] = disk.pack(); localStorage.setItem(HELD_KEY, JSON.stringify(all)); return true; } catch (e) { return false; }
  }
  // What is kept under `key`. Text that can't be read is moved out of the way, not deleted, so it never stops a sign-in.
  function readKept(key) {
    const raw = localStorage.getItem(key);
    try { const v = JSON.parse(raw || 'null'); if (v === null || (typeof v === 'object' && !Array.isArray(v))) return v; } catch (e) { /* damaged */ }
    localStorage.removeItem(key); // first, as there may be no room for both
    try { localStorage.setItem(key + ':damaged:' + Date.now(), raw); } catch (e) { localStorage.setItem(key, raw); throw e; }
    return null;
  }
  // Two copies of one account's data as one: everything in either stays, and what differs is a conflict to choose from.
  function joinKept(held, aside) {
    const now = S;
    try {
      const d = JSON.parse(held); S = migrate(d);
      const ch = chunksOf(migrate(JSON.parse(aside))); for (const id of Object.keys(ch)) mergeDoc(id, null, SYNC.split(id, ch[id]));
      return JSON.stringify(Object.assign({}, S, { _sync: d._sync }));
    } catch (e) { localStorage.setItem(HELD_KEY + ':damaged:' + Date.now(), held); return aside; } finally { S = now; }
  }
  function takeHeld(uid) {
    try {
      const all = JSON.parse(localStorage.getItem(HELD_KEY) || '{}'); if (!all[uid]) return;
      const d = JSON.parse(all[uid]), here = real() ? S : null; S = migrate(d); CL.rec = (d._sync && d._sync.rec) || null;
      if (here) { const ch = chunksOf(here); for (const id of Object.keys(ch)) mergeDoc(id, null, SYNC.split(id, ch[id])); }
      disk.write(); if (disk.full) return; delete all[uid];
      if (Object.keys(all).length) localStorage.setItem(HELD_KEY, JSON.stringify(all)); else localStorage.removeItem(HELD_KEY);
    } catch (e) { /* stays set aside */ }
  }
  /* ----- Conflicts: two versions of one thing, for the person to choose ----- */
  const conflictBar = () => (S.conflicts.length && !S.demo ? `<div class="demo-bar backup-bar" id="conflict-bar"><span>${T('conflictBar', { n: S.conflicts.length })}</span><button type="button" class="btn sm" data-act="openConflicts">${T('conflictOpen')}</button></div>` : '');
  function conflictText(c, v) {
    if (v == null) return t('conflictGone');
    if (typeof v !== 'object') return typeof v === 'boolean' ? t(v ? 'conflictOn' : 'conflictOff') : typeof v === 'number' ? fmt(v, 1) : String(v);
    if (v.per) { const n = entryTotal(v); return `${v.name || t('quickDefault')} · ${fmt(n.k)} kcal`; }
    return [v.name, v.k && v.unit ? `${fmt(v.k)} kcal` : '', v.kcal ? `${fmt(v.kcal)} kcal` : '', v.mins ? qtyUnit(v.mins, 'min') : '', v.ml ? `${v.ml} ml` : '', v.r != null && !v.name ? `${v.r}/10` : ''].filter(Boolean).join(' · ') || t('conflictOther');
  }
  function conflictWhere(c) {
    const day = /^\d{4}-\d\d-\d\d/.test(c.path) ? c.path.slice(0, 10) : '', f = day ? c.path.slice(11).split('/')[0] : c.path.split('/')[0];
    return [t({ log: 'eodRow_food', water: 'water', workouts: 'workout', weight: 'weight', steps: 'steps', burn: 'watchBurn', i: 'meals', weeks: 'week' }[f] || 'tab_settings'), day ? fmtDate(day, true) : ''].filter(Boolean).join(t('sep'));
  }
  function renderConflicts() {
    return `<div class="sh-head"><h2>${T('conflictTitle')}</h2>${closeBtn()}</div><p>${T('conflictBody')}</p>${S.conflicts.map(c => `<section class="card"><b>${esc(conflictWhere(c))}</b>
      <p class="fine">${T('conflictKept')} ${esc(conflictText(c, SYNC.split(c.doc, chunksOf(S)[c.doc])[c.path]))}</p><p class="fine">${T('conflictMine')} ${esc(conflictText(c, c.mine))}</p>
      <div class="sh-actions"><button type="button" class="btn grow" data-act="cfDrop" data-id="${esc(c.id)}">${T('conflictDrop')}</button><button type="button" class="btn primary grow" data-act="cfUse" data-id="${esc(c.id)}">${T(c.mine == null ? 'delete' : 'conflictUse')}</button></div></section>`).join('')}`;
  }
  function settleConflict(id, use) {
    const c = S.conflicts.find(x => x.id === id); if (!c) return;
    if (use) { const was = SYNC.split(c.doc, chunksOf(S)[c.doc]), units = Object.assign({}, was); if (c.mine == null) delete units[c.path]; else units[c.path] = c.mine; putUnits(c.doc, was, units); }
    S.conflicts = S.conflicts.filter(x => x.id !== id); save();
    if (S.conflicts.length) refreshSheet(topSheet('conflicts')); else { closeSheet(); render(); }
  }
  // Reset: erase the account copy too. At once if it can be reached; later, only the versions known here now
  // (`rec.docs` stays, to tell), as other devices may have saved more by then.
  function cloudWipe(later) {
    if (!CL.rec) return;
    CL.rec.wipe = true; CL.merged = false; CL.wipeAll = later ? null : CL.rec;
    if (CL.state !== 'local') setTimeout(cloudSync, 0);
  }
  /* ================= Accounts (on the Qoot server) ================= */
  // Each person signs in (email and password, or Google), and their data is kept on the server under their
  // account, using the same documents and merging as the Claude-link copy above. The browser copy stays the
  // one the app reads, so it opens at once and works offline. A device remembers whose data it holds, so
  // another person signing in on it never sees (or receives) the previous person's data.
  const ACCT_KEY = 'qoot:acct', OWNER_KEY = 'qoot:owner', ASIDE_KEY = 'qoot:aside', BYE_KEY = 'qoot:bye', GONE_KEY = 'qoot:gone';
  // On a static host (GitHub Pages, any plain file server) there is no /api: the app then runs as before accounts
  // existed, with data in this browser only. Remembered, so the sign-in screen doesn't flash on every visit.
  const NOSERVER_KEY = 'qoot:noserver';
  const ACC = { user: null, cfg: { google: null, reset: false }, mode: 'login', busy: false, offline: false, reset: null, dead: false, ended: false, say: null, typed: {}, was: null, asked: false, again: 0, gis: null, noServer: false };
  try { ACC.noServer = localStorage.getItem(NOSERVER_KEY) === '1'; } catch (e) { ACC.noServer = false; }
  if (ACC.noServer) CL.state = 'none';
  try { ACC.user = JSON.parse(localStorage.getItem(ACCT_KEY) || 'null'); } catch (e) { ACC.user = null; }
  { const m = location.search.match(/[?&]reset=([\w-]{20,})/); if (m) { ACC.reset = m[1]; ACC.mode = 'reset'; } }
  const needAuth = () => SERVER && !ACC.noServer && ((!ACC.user && !S.demo) || ACC.mode === 'reset' || ACC.mode === 'forgot'); // demo data opens the app without an account (and is never synced)
  async function apiCall(method, p, body, more) {
    const ctl = window.AbortController ? new AbortController() : null, tm = setTimeout(() => ctl && ctl.abort(), p === '/api/data' ? 45000 : 15000); // a part of the data can be 200 KB and more
    let r, j = {};
    try {
      r = await fetch(p, { method, credentials: 'same-origin', cache: 'no-store', headers: Object.assign(body ? { 'Content-Type': 'application/json' } : {}, /^\/api\/(data|password|account)/.test(p) && CL.uid ? { 'X-Qoot-User': CL.uid } : null, more), body: body ? JSON.stringify(body) : undefined, signal: ctl ? ctl.signal : undefined });
      try { j = await r.json(); } catch (e) { if (e.name !== 'SyntaxError') throw e; /* no body */ }
    } catch (e) { throw Object.assign(new Error('offline'), { code: 'offline' }); } finally { clearTimeout(tm); }
    if (!r.ok) throw Object.assign(new Error(j.error || 'http'), { doc: j.doc, wait: j.wait, code: r.status === 409 && j.error === 'conflict' ? 'conflict' : r.status === 401 && j.error === 'signedOut' ? 'signedOut' : r.status === 507 ? 'quota_exceeded' : 'http', api: j.error || 'server', status: r.status });
    return j;
  }
  // The server, behind the same small interface the Claude link's database offers.
  const serverCol = {
    onSnapshot(ok, bad) {
      // Says which versions it holds, so only what changed is sent; a lot at once comes in parts. The parts
      // received stay for the next try if one fails.
      const have = {}, got = CL.got = CL.got || new Map(), known = (!S.demo && CL.rec && CL.rec.docs) || {};
      for (const id of Object.keys(known)) if (known[id].ix && known[id].r) have[id] = known[id].r;
      for (const [id, d] of got) if (d.same) got.delete(id); else if (d.r) have[id] = d.r;
      const part = n => apiCall('GET', '/api/data', null, { 'X-Qoot-Have': JSON.stringify(have) }).then(j => {
        const docs = j.docs, more = docs && docs.some(d => d.later); if (!docs || CL.got !== got || (more && n > 60)) throw { code: 'retry' }; // cut short, or another person's by now
        for (const d of docs) if (!d.later && !(d.same && got.has(d.id))) { got.set(d.id, d); if (d.r) have[d.id] = d.r; }
        const el = document.getElementById('load-n'); if (el) el.textContent = t('loadPart', { n: fmt(100 * docs.filter(d => !d.later).length / docs.length) });
        if (more) { CL.tries = 0; return part(n + 1); }
        CL.got = null;
      });
      part(1).then(() => ok({ metadata: { fromCache: false }, docs: [...got.values()].map(d => ({ id: d.id, exists: true, data: () => d })) })).catch(bad);
      return () => {};
    },
    doc: id => ({ set: b => apiCall('PUT', '/api/data/' + id, b), delete: (base, w) => apiCall('DELETE', '/api/data/' + id, { base, w }) }),
  };
  function setUser(u) {
    ACC.user = { id: u.id, email: u.email, name: u.name || '', google: !!u.google, password: !!u.password, deletePassword: !!u.deletePassword };
    try { localStorage.setItem(ACCT_KEY, JSON.stringify(ACC.user)); } catch (e) { /* ignore */ }
  }
  // Signing out counts once the server has ended the session. Offline (or if it couldn't save that), a note
  // stays, and until it's done this browser doesn't use the session it still holds. True when nothing is left.
  async function sayBye(now) { // now: even if there was no room for the note
    try { if (!now && !localStorage.getItem(BYE_KEY)) return true; } catch (e) { return true; }
    try { await apiCall('POST', '/api/logout'); } catch (e) { if (![404, 405, 501].includes(e.status)) return false; }
    try { localStorage.removeItem(BYE_KEY); } catch (e) { /* ignore */ }
    return true;
  }
  // The server answered, and it has accounts: a note that it can't be reached goes, and the sign-in options
  // (Google, password reset) are asked for if they haven't come yet.
  function reached() {
    if (ACC.offline) { ACC.offline = false; ACC.say = null; if (needAuth() && !sheets.length) render(); }
    if (!ACC.asked) apiCall('GET', '/api/config').then(c => { ACC.asked = true; ACC.cfg = Object.assign(ACC.cfg, c); if (needAuth() && !sheets.length) render(); }).catch(() => { /* asked again with the next answer */ });
  }
  async function serverStart() {
    clearTimeout(ACC.again); const who = ACC.user;
    const down = () => { ACC.offline = true; if (needAuth() && !sheets.length) render(); ACC.again = setTimeout(() => { if (!ACC.user && !ACC.busy) serverStart(); }, 30000); };
    if (!(await sayBye())) { ACC.user = null; down(); return; }
    try { const { user } = await apiCall('GET', '/api/me'); if (ACC.user !== who) return; setUser(user); serverFound(); reached(); }
    catch (e) {
      if (ACC.user !== who) return; // signed in meanwhile
      if (e.code !== 'offline' && [404, 405, 501].includes(e.status)) { noServer(); return; } // a static host: no accounts here
      if (e.status) { serverFound(); reached(); }
      if (e.code === 'signedOut') { if (ACC.user) sessionEnded(); else if (needAuth()) { closeAll(); render(); } return; }
      if (!ACC.user) { down(); return; } // no account known here yet
    }
    if (!needAuth() && !CL.uid) serverSync(); // offline with a known account: keep working, sync when back
  }
  function noServer() {
    const was = ACC.noServer;
    ACC.noServer = true; ACC.offline = false; CL.state = 'none'; CL.why = '';
    try { localStorage.setItem(NOSERVER_KEY, '1'); } catch (e) { /* ignore */ }
    if (!was && !sheets.length) render();
  }
  function serverFound() {
    if (!ACC.noServer) return;
    ACC.noServer = false; CL.state = 'wait';
    try { localStorage.removeItem(NOSERVER_KEY); } catch (e) { /* ignore */ }
  }
  function serverSync(fresh) { // fresh: a new account, with nothing to wait for
    if (disk.unseen()) { location.reload(); return; }
    if (S.demo) takeAside(); // a reset link opened during the tour: what was set aside for it counts again
    try { // and if the tour ended some other way (a backup brought in), it waits with what is held for its owner
      const kept = readKept(ASIDE_KEY), of = kept && kept._sync && kept._sync.rec && kept._sync.rec.uid;
      if (of) {
        const raw = localStorage.getItem(ASIDE_KEY), all = readKept(HELD_KEY) || {};
        all[of] = all[of] && all[of] !== raw ? joinKept(all[of], raw) : raw;
        localStorage.setItem(HELD_KEY, JSON.stringify(all)); localStorage.removeItem(ASIDE_KEY);
      }
    } catch (e) { // no room
      // clearLocal would discard the only copy of the previous owner's edits.
      try { localStorage.setItem(BYE_KEY, '1'); } catch (_) { /* full */ }
      forgetUser(); toast(t('heldNoRoom')); sayBye(true); return;
    }
    const uid = ACC.user.id;
    let owner = null; try { owner = localStorage.getItem(OWNER_KEY); } catch (e) { /* ignore */ }
    if (owner && owner !== uid) { // another person's data on this device
      if ((unsent() || (photosIn ? myPhotos().length : /"photo":"/.test(JSON.stringify(S)))) && (!CL.rec || CL.rec.uid === owner) && !holdFor(owner)) { toast(t('heldNoRoom')); apiCall('POST', '/api/logout').catch(() => { /* the session ends by itself */ }); forgetUser(); return; }
      clearLocal();
    }
    takeHeld(uid);
    try { localStorage.setItem(OWNER_KEY, uid); } catch (e) { /* ignore */ }
    if (!S.onboarded && !S.settings.name && ACC.user.name) S.settings.name = ACC.user.name;
    CL.uid = uid; CL.col = serverCol; CL.rec = recLoad(uid); CL.state = 'wait'; CL.why = ''; CL.merged = false; CL.tries = 0; CL.skip.clear(); CL.got = null; CL.late = false; CL.load = !fresh && !S.onboarded && !CL.rec.wipe;
    disk.write();
    if (!sheets.length) render();
    cloudSync();
  }
  // Removes this device's copy (data, photos, sync notes). The account keeps everything.
  function clearLocal() {
    const lng = S.settings.lang; S = defaultState(); S.settings.lang = lng;
    CL.rec = null; CL.merged = false; disk.raw = null;
    try { [STORE_KEY, CLOUD_KEY, OWNER_KEY, BACKUP_KEY, ASIDE_KEY].forEach(k => localStorage.removeItem(k)); } catch (e) { /* ignore */ }
    disk.write();
    if (localStorage.getItem(HELD_KEY)) gcPhotos(); // someone's unsent changes wait here: only their photos stay
    else { PHOTOS.clear(); THUMBS.clear(); idbDo('readwrite', st => st.clear()).catch(() => { /* nothing stored */ }); }
  }
  function forgetUser(ended) {
    toastOff();
    ACC.ended = !!ended; ACC.user = null; try { localStorage.removeItem(ACCT_KEY); } catch (e) { /* ignore */ }
    clearTimeout(CL.timer); clearTimeout(CL.retry);
    CL.state = 'wait'; CL.why = ''; CL.uid = null; CL.col = null; CL.merged = false;
    if (!ACC.reset) ACC.mode = 'login'; closeAll(); UI.tab = 'home'; UI.date = todayKey(); render(); window.scrollTo(0, 0);
  }
  // The session ended elsewhere (expired, or the password changed): sign in again. Data stays on this
  // device until then, and goes up with the next sign-in to the same account. The form says why, unless
  // another tab signed out: that one has already removed the account's name.
  function sessionEnded() {
    let here = false; try { here = localStorage.getItem(ACCT_KEY) === JSON.stringify(ACC.user); } catch (e) { /* storage blocked */ }
    forgetUser(here);
  }
  function endReset() { ACC.reset = null; ACC.dead = false; try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ } }
  function signedIn(u, fresh) {
    ACC.offline = false; setUser(u);
    try { localStorage.removeItem(BYE_KEY); } catch (e) { /* ignore */ } // signing in ended the session this browser had
    if (ACC.mode === 'reset') endReset();
    ACC.typed = {}; ACC.mode = 'login'; serverSync(fresh); window.scrollTo(0, 0);
  }

  const authErrText = e => {
    const k = 'authErr_' + (e.code === 'offline' ? (navigator.onLine === false ? 'offline' : 'unreachable') : e.api === 'tooMany' && e.wait > 0 ? 'wait' : e.api);
    return I18N.en.s[k] != null ? t(k, { field: e.field && t(e.field).toLowerCase(), time: e.wait > 90 ? tn('authHours', Math.ceil(e.wait / 60)) : e.wait > 0 && tn('authMins', Math.ceil(e.wait)) }) : t('authErr_server');
  };
  const authVal = id => { const el = document.getElementById(id); return el ? el.value : ''; };
  const authForm = () => document.querySelector('form.auth, .layer:not(.closing) form.acct'); // the sign-in page, or the password and delete sheets
  function authMsg(say, ok) { ACC.say = say && { say, ok: !!ok }; const f = authForm(), el = f && f.querySelector('.err'); if (el) { el.textContent = say ? say() : ''; el.classList.toggle('ok', !!ok); } }
  const authLock = () => document.querySelectorAll('.auth button, .acct button').forEach(b => { b.disabled = ACC.busy; });
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/; // the server's own rule
  const AT_FAULT = { badEmail: '[type=email]', emailTaken: '[type=email]', badLogin: '[type=password]', badCurrent: '[autocomplete=current-password]', shortPassword: '[autocomplete=new-password]', weakPassword: '[autocomplete=new-password]' };
  async function authDo(p, body, after, method = 'POST') {
    if (ACC.busy || !authForm()) return;
    let bad = null;
    const fields = authForm().querySelectorAll(p === '/api/forgot' ? '[required][type=email]' : '[required]');
    const el = p !== '/api/google' && [...fields].find(i => !i.value || (i.type === 'email' && !EMAIL.test(i.value)));
    if (el) bad = el.value || ACC.mode === 'forgot' ? { api: 'badEmail' } : { api: 'need', field: el.dataset.l };
    else {
      ACC.busy = true; authMsg(null); authLock();
      try { const j = await apiCall(method, p, body); reached(); await after(j); }
      catch (e) { bad = e; if (e.code === 'offline') ACC.offline = needAuth(); else reached(); }
      finally { ACC.busy = false; authLock(); }
    }
    if (bad && bad.code === 'signedOut') { sessionEnded(); return; }
    if (bad) { if (bad.api === 'badToken') ACC.dead = true; authMsg(() => authErrText(bad)); if (ACC.dead) render(); }
    // The buttons were off meanwhile, which drops the focus: back to the field at fault, or else the button.
    const f = authForm(), at = f && (el || (bad && AT_FAULT[bad.api] && f.querySelector(AT_FAULT[bad.api])) || (document.activeElement === document.body && f.querySelector('.primary, .danger-fill')));
    if (at) at.focus();
    if (bad && f) f.querySelector('.err').scrollIntoView({ block: 'nearest' });
  }
  const pwField = (id, auto, label = 'authPassword') => `<label class="field"><span>${T(label)}</span><input id="${id}" type="password" dir="ltr" autocomplete="${auto}" minlength="8" maxlength="200" required data-l="${label}"></label>`;
  const emailField = () => `<label class="field"><span>${T('authEmail')}</span><input id="auth-email" type="email" dir="ltr" inputmode="email" autocomplete="email" maxlength="200" required data-l="authEmail"></label>`;
  const userField = email => `<input type="text" autocomplete="username" value="${esc(email)}" hidden>`; // tells a password manager whose password it is
  // The form is drawn again when the sign-in options come and when the language or the form changes. The inputs
  // themselves move over, so what was typed and the caret stay (a password only on the same form), and so does the focus.
  function authBack() {
    const f = document.querySelector('form.auth'), [old, at] = ACC.was; ACC.was = null;
    if (old) old.querySelectorAll('input[id]').forEach(i => { if (i.type !== 'password') ACC.typed[i.id] = i; });
    f.querySelectorAll('input[id]').forEach(i => { const was = i.type !== 'password' ? ACC.typed[i.id] : old && old.dataset.submit === f.dataset.submit && old.querySelector('#' + i.id); if (was) i.replaceWith(was); });
    authLock();
    const same = document.activeElement === document.body && at !== document.body && [...appEl.querySelectorAll('button, input')].find(x => x.id === at.id && x.type === at.type && x.dataset.act === at.dataset.act && x.dataset.v === at.dataset.v);
    if (same) same.focus({ preventScroll: true });
  }
  function viewAuth() {
    const m = ACC.mode, google = ACC.cfg.google && (m === 'login' || m === 'signup'), old = document.querySelector('form.auth');
    ACC.was = [old, document.activeElement]; if (!old) ACC.say = null;
    const err = `<p class="err${ACC.say && ACC.say.ok ? ' ok' : ''}" id="auth-err" role="alert">${ACC.say ? esc(ACC.say.say()) : ''}</p>`;
    let form;
    if (m === 'reset') form = `<form class="card auth" data-submit="authReset" novalidate><h2 class="ch">${T('authResetTitle')}</h2><p class="fine">${T('authResetBody')}</p>
      ${userField('')}${pwField('auth-pw', 'new-password', 'authNewPassword')}${err}
      ${ACC.dead ? `<button type="button" class="btn primary big" data-act="authMode" data-v="forgot">${T('authNewLink')}</button>` : `<button type="submit" class="btn primary big">${T('authResetDo')}</button>`}
      <button type="button" class="btn" data-act="authMode" data-v="login">${T('authBackLogin')}</button></form>`;
    else if (m === 'forgot') form = `<form class="card auth" data-submit="authForgot" novalidate><h2 class="ch">${T('authForgotTitle')}</h2><p class="fine">${T('authForgotBody')}</p>
      ${emailField()}${err}
      <button type="submit" class="btn primary big">${T('authForgotDo')}</button>
      <button type="button" class="btn" data-act="authMode" data-v="login">${T('authBackLogin')}</button></form>`;
    else form = `<form class="card auth" data-submit="${m === 'signup' ? 'authSignup' : 'authLogin'}" novalidate>
      ${seg('authMode', [['login', t('authLogin')], ['signup', t('authSignup')]], m, 'full')}
      ${m === 'login' && ACC.ended ? `<p class="note" role="status">${T('authEnded')}</p>` : ''}${google ? `<div class="g-wrap"><div id="g-btn"></div></div><div class="or"><span>${T('authOr')}</span></div>` : ''}
      ${m === 'signup' ? `<label class="field"><span>${T('authName')} <small>(${T('optional')})</small></span><input id="auth-name" autocomplete="name" maxlength="60"></label>` : ''}
      ${emailField()}${pwField('auth-pw', m === 'signup' ? 'new-password' : 'current-password')}
      ${m === 'signup' ? `<p class="fine">${T('authPwHint')}</p>` : ''}
      ${err}
      <button type="submit" class="btn primary big">${T(m === 'signup' ? 'authSignupDo' : 'authLoginDo')}</button>
      ${m === 'login' && ACC.cfg.reset ? `<button type="button" class="btn link" data-act="authMode" data-v="forgot">${T('authForgot')}</button>` : ''}
      ${m === 'login' ? `<button type="button" class="btn big" data-act="demo">${T('obDemo')}</button>` : ''}</form>`;
    return `<main class="onboard auth-page"><div class="ob-head"><div class="brand">${wordmark('wm-hero')}${betaTag()}</div>${seg('lang', Object.keys(I18N).map(k => [k, I18N[k].label]), lang())}</div>
      ${nightScene()}<h1 class="ob-t">${T('authTitle')}</h1><p class="lede">${T('authBody')}</p>
      ${ACC.offline && !ACC.say ? `<p class="fine center">${T(navigator.onLine === false ? 'authOffline' : 'authErr_unreachable')}</p>` : ''}${form}
      <p class="fine center">${T('authPrivacy')}</p>${betaNote()}</main>`;
  }
  // Google's sign-in button, loaded only when the server has a Client ID.
  function loadGis() {
    if (!ACC.gis) ACC.gis = new Promise((res, rej) => {
      const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
      sc.onload = () => res(window.google); sc.onerror = () => { ACC.gis = null; rej(new Error('gis')); };
      document.head.append(sc);
    });
    return ACC.gis;
  }
  function mountGoogle() {
    const el = document.getElementById('g-btn');
    if (!el || !ACC.cfg.google) return;
    loadGis().then(g => {
      if (!el.isConnected) return;
      g.accounts.id.initialize({ client_id: ACC.cfg.google, callback: r => authDo('/api/google', { credential: r.credential }, j => signedIn(j.user)), ux_mode: 'popup' });
      g.accounts.id.renderButton(el, { theme: 'filled_black', size: 'large', shape: 'rectangular', text: ACC.mode === 'signup' ? 'signup_with' : 'signin_with', locale: lang(), width: Math.min(400, el.parentElement.clientWidth || 320) });
    }).catch(() => { el.innerHTML = `<p class="fine center">${T('authGoogleFail')}</p>`; });
  }

  function accountCard() {
    if (!SERVER || !ACC.user) return '';
    const u = ACC.user;
    return `<section class="card" id="account-card"><h2 class="ch">${T('accountTitle')}</h2>
      <p class="fine">${T('accountAs', { who: u.name ? u.name + ' · ' + u.email : u.email })}</p>
      <div class="btn-row">${u.password ? `<button type="button" class="btn" data-act="openPw">${spr('sliders')}<span>${T('changePw')}</span></button>` : ''}
        <button type="button" class="btn" id="logout-btn" data-act="logout">${spr('chevEnd')}<span>${T('logout')}</span></button></div></section>`;
  }
  // Last on the page, far from signing out: people pressed one for the other.
  const deleteAccountRow = () => (SERVER && ACC.user ? `<div class="btn-row" id="del-acct"><button type="button" class="btn danger" data-act="openDelAcct">${spr('trash')}<span>${T('deleteAccount')}</span></button></div>` : '');
  function cloudText() {
    if (CL.state === 'none') return T('dataLocal');
    const k = CL.state === 'on' ? (CL.why === 'tooBig' ? 'cloudTooBig' : 'cloudOn') : CL.state === 'wait' ? 'cloudWait'
      : CL.state === 'fail' ? (CL.why === 'full' ? 'cloudFull' : 'cloudRetry') : CL.why === 'noWrite' ? 'cloudNoWrite' : CL.why === 'signedOut' ? 'cloudSignedOut' : 'cloudOff';
    return T(k, { time: CL.last ? fmtTime(CL.last) : '' }) + (CL.state === 'on' && CL.last ? ' ' + T('cloudLast', { time: fmtTime(CL.last) }) : '');
  }
  function cloudPaint() {
    if (document.getElementById('acct-load') && !sheets.length) render();
    const el = document.getElementById('cloud-st'); if (el) { el.innerHTML = cloudText(); el.dataset.state = CL.state; }
    if (UI.tab === 'home' && !sheets.length && !document.getElementById('backup-bar') !== !backupNudge()) render();
  }
  const backupBar = () => {
    if (!backupNudge()) return '';
    const file = SERVER || CL.state === 'none' || DL;
    return `<div class="demo-bar backup-bar" id="backup-bar"><span>${T('backupNudge')}</span><span class="row-btns"><button type="button" class="btn sm" data-act="${file ? 'exportFile' : 'exportCopy'}">${T(file ? 'backupNow' : 'exportCopy')}</button><button type="button" class="icon-btn sm" data-act="snoozeBackup" aria-label="${T('backupLater')}">${spr('x')}</button></span></div>`;
  };
  const rescueNote = () => {
    let has = false; try { has = !!localStorage.getItem(RESCUE_KEY); } catch (e) { /* none */ }
    return has ? `<p class="fine center rescue">${T('rescueNote')} <button type="button" class="btn sm" data-act="copyRescue">${T('rescueCopy')}</button></p>` : '';
  };
  // Data only in this browser: after a few days of logging, a nudge to save a copy every week or so.
  function backupNudge() {
    if (!(CL.state === 'local' || CL.state === 'none') || !real()) return false;
    if (Date.now() - lastBackup() < 7 * 864e5) return false;
    return Object.keys(S.days).filter(hasLog).length >= 3;
  }

  /* ================= Printable report ================= */
  function printBars(pts, goal) {
    const W = 680, H = 150, n = pts.length, max = Math.max(goal * 1.15 || 0, ...pts.map(p => p.v || 0), 1), bw = Math.min(28, (W - 20) / n * 0.6), rtl = isRTL();
    const x = i => { const v = 10 + (i + 0.5) * (W - 20) / n; return rtl ? W - v : v; }, y = v => H - 22 - v / max * (H - 34);
    return `<svg viewBox="0 0 ${W} ${H}" class="rp-chart" role="img" shape-rendering="crispEdges">${goal ? `<line x1="10" x2="${W - 10}" y1="${y(goal)}" y2="${y(goal)}" stroke="#111" stroke-width="1.2" stroke-dasharray="5 4"/><text x="${rtl ? W - 12 : 12}" y="${y(goal) - 5}" font-size="11" text-anchor="start" fill="#111">${esc(t('goalIs', { n: fmt(goal) }))}</text>` : ''}
      ${pts.map((p, i) => `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${y(p.v || 0).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - 22 - y(p.v || 0)).toFixed(1)}" fill="#55486b"/><text x="${x(i).toFixed(1)}" y="${H - 6}" font-size="11" text-anchor="middle" fill="#444">${esc(p.x)}</text>`).join('')}
      <line x1="10" x2="${W - 10}" y1="${H - 22}" y2="${H - 22}" stroke="#999"/></svg>`;
  }
  const signed = v => (v < 0 ? '−' : '') + fmt(Math.abs(v));
  function reportHTML() {
    const d = UI.dash, days = periodDays(d.mode, d.anchor), st = stats(days), g = goals(), tk = todayKey(), cis = checkins(d.mode, days);
    const title = t(d.mode === 'week' ? 'reportWeekly' : d.mode === 'month' ? 'reportMonthly' : 'reportYearly');
    const range = d.mode === 'week' ? fmtRange(days[0], days[6]) : periodLabel(d.mode, d.anchor);
    const avgW = ks => { const w = ks.filter(weightOf); return w.length ? fmt(w.reduce((a, k) => a + weightOf(k), 0) / w.length, 1) : '–'; };
    const rows = d.mode === 'year'
      ? Array.from({ length: 12 }, (_, m) => {
        const ks = days.filter(k => parseKey(k).getMonth() === m && k <= tk), lg = ks.filter(hasLog);
        const avg = lg.length ? mul(sum4(lg.map(dayTotals)), 1 / lg.length) : null, wd = ks.filter(k => waterOf(k) > 0), xd = ks.filter(k => burnedOf(k) > 0), bl = balanceOver(ks);
        return [monthName(parseKey(days[0]).getFullYear(), m), `${lg.length}`, avg, wd.length ? fmtL(wd.reduce((a, k) => a + waterOf(k), 0) / wd.length) : '–', xd.length ? fmt(xd.reduce((a, k) => a + burnedOf(k), 0) / xd.length) : '–', bl.n ? signed(bl.avg) : '–', avgW(ks)];
      })
      : days.map(k => [`${weekdayName(k, 'short')} ${fmtDate(k)}${isRest(k) ? ` (${t('restDay')})` : ''}`, '', hasLog(k) ? dayTotals(k) : null, waterOf(k) ? fmtL(waterOf(k)) : '–', burnedOf(k) ? fmt(burnedOf(k)) : '–', balanceOf(k) != null ? signed(balanceOf(k)) : '–', weightOf(k) ? fmt(weightOf(k), 1) : '–']);
    const cols = d.mode === 'year' ? [t('month'), t('daysLogged'), t('avgCalories'), t('protein'), t('fat'), t('carbs'), t('waterL'), t('activityKcal'), t('balCol'), t('weightKg')] : [t('date'), t('calories'), t('protein'), t('fat'), t('carbs'), t('waterL'), t('activityKcal'), t('balCol'), t('weightKg')];
    const body = rows.map(r => `<tr><td>${esc(r[0])}</td>${d.mode === 'year' ? `<td>${r[1]}</td>` : ''}${r[2] ? `<td>${fmt(r[2].k)}</td><td>${fmt(r[2].p)}</td><td>${fmt(r[2].f)}</td><td>${fmt(r[2].c)}</td>` : '<td>–</td><td>–</td><td>–</td><td>–</td>'}<td>${r[3]}</td><td>${r[4]}</td><td>${r[5]}</td><td>${r[6]}</td></tr>`).join('');
    const rated = cis.filter(([, c]) => c.r > 0), avgR = rated.length ? rated.reduce((a, [, c]) => a + c.r, 0) / rated.length : null;
    const cell = (label, val, sub) => `<div><small>${label}</small><b dir="ltr">${val}</b><span>${sub}</span></div>`;
    return `<div class="rp" dir="${I18N[lang()].dir}" lang="${lang()}">
      <header class="rp-h"><div class="rp-wm">${wordmark('wm-print')}</div><div class="rp-t"><h1>${esc(title)}</h1><p>${esc(range)}</p>${S.settings.name ? `<p>${esc(S.settings.name)}</p>` : ''}</div></header>
      <div class="rp-k">
        ${cell(T('avgCalories'), st.avg ? fmt(st.avg.k) : '–', T('goalIs', { n: fmt(g.k) }))}
        ${cell(T('avgProtein'), st.avg ? fmt(st.avg.p) + 'g' : '–', T('goalIs', { n: fmt(g.p) + 'g' }))}
        ${cell(T('avgFat'), st.avg ? fmt(st.avg.f) + 'g' : '–', T('goalIs', { n: fmt(g.f) + 'g' }))}
        ${cell(T('avgCarbs'), st.avg ? fmt(st.avg.c) + 'g' : '–', T('goalIs', { n: fmt(g.c) + 'g' }))}
        ${cell(T('daysLogged'), `${st.logged.length} / ${st.past.length || days.length}`, T('withinGoal', { days: tn('days', st.within) }))}
        ${cell(T('avgWater'), st.water != null ? fmtL(st.water) + ' L' : '–', hitLine(st.waterHit))}
        ${cell(T('avgBurned'), st.burned != null ? fmt(st.burned) + ' kcal' : '–', T('totalBurned', { n: fmtK(st.burnedTotal) }))}
        ${cell(T('avgWatch'), st.watch != null ? fmt(st.watch) + ' kcal' : '–', st.watch != null ? T('watchDays', { n: tn('days', st.watchDays) }) : '')}
        ${cell(T(st.bal.total < 0 ? 'balTotalSur' : 'balTotalDef'), st.bal.n ? fmt(Math.abs(st.bal.total)) + ' kcal' : '–', st.bal.n ? T('balAvg', { n: fmt(Math.abs(st.bal.avg)), d: tn('days', st.bal.n) }) : '')}
        ${cell(T('weight'), st.wLast != null ? fmt(st.wLast, 1) + ' kg' : '–', esc(st.wDays.length > 1 ? wChange(st.wFirst, st.wLast) : ''))}
        ${cell(T(d.mode === 'week' ? 'weekRating' : 'avgRating'), avgR != null ? fmt(avgR, 1) + '/10' : '–', esc(tn('ratings', rated.length)))}
      </div>
      <h2>${T(d.mode === 'year' ? 'calByMonth' : 'calByDay')}</h2>${printBars(seriesFor(d.mode, days, k => dayTotals(k).k), g.k)}
      <h2>${T('details')}</h2><table class="rp-tbl"><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>
      ${cis.length ? `<h2>${T('checkins')}</h2>${cis.map(([s, c]) => `<div class="rp-ci"><b>${esc(fmtRange(s, addDays(s, 6)))}: <span dir="ltr">${c.r ? c.r + '/10' : '–'}</span></b> <span>${[['eat', 'ciEat'], ['train', 'ciTrain'], ['sleep', 'ciSleep']].filter(([k]) => c[k]).map(([k, l]) => `${esc(t(l))} <span dir="ltr">${c[k]}/5</span>`).join(esc(t('sep')))}</span>${c.note ? `<p>${esc(c.note)}</p>` : ''}</div>`).join('')}` : ''}
      <footer>${T('printedOn', { d: fmtDate(tk) })}${esc(t('sep'))}${T('appName')}</footer></div>`;
  }
  function printReport() {
    const el = document.getElementById('print');
    el.innerHTML = reportHTML();
    try { window.print(); } catch (e) { toast(t('printFailed')); }
  }

  /* ================= Toast ================= */
  let toastTimer = 0, toastFn = null;
  const toastOff = () => { clearTimeout(toastTimer); toastEl.classList.remove('show'); toastFn = null; };
  function toast(msg, action) {
    toastEl.innerHTML = `<span>${esc(msg)}${disk.full ? `<br>${T('storageWarn')}` : ''}</span>${action ? `<button type="button" data-act="toastAct">${esc(action.label)}</button>` : ''}`;
    toastFn = action ? action.fn : null;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.classList.remove('show'); toastFn = null; }, action ? 6000 : 2400);
  }

  /* ================= Sample data ================= */
  function seedDemo() {
    const lng = S.settings.lang;
    S = defaultState();
    Object.assign(S.settings, { lang: lng, weekStart: 5, restDays: [4] }); // the week runs Friday to Thursday, Thursday is rest
    Object.assign(S.goals, { p: 140, f: 70, c: 240, water: 3000 });
    S.onboarded = true; S.demo = true;
    Object.assign(S.settings, { track: { workouts: true, watch: true, steps: true }, trackAsked: true });
    const tr = (ar, en) => (lng === 'en' ? en : ar);
    const F = (name, amt, unit, k, p, f, c) => { const x = { id: 'f_' + uid(), name, amt, unit, k, p, f, c }; S.foods.push(x); return x; };
    // Everyday foods with standard nutrition values (per 100 g or per piece); every sample meal below is built
    // from them, so its calories and macros add up exactly. Sample data only, not a meal plan or advice.
    const oats = F(tr('شوفان', 'Rolled oats'), 100, 'g', 379, 13.2, 6.5, 67.7);
    const milk = F(tr('حليب قليل الدسم', 'Low-fat milk'), 100, 'ml', 46, 3.3, 1.5, 4.9);
    const banana = F(tr('موز', 'Banana'), 1, 'piece', 105, 1.3, 0.4, 27);
    const berries = F(tr('توت مشكّل', 'Mixed berries'), 100, 'g', 50, 0.7, 0.3, 12);
    const apple = F(tr('تفاح', 'Apple'), 1, 'piece', 95, 0.5, 0.3, 25);
    const egg = F(tr('بيض مسلوق', 'Boiled egg'), 1, 'piece', 78, 6.3, 5.3, 0.6);
    const wgBread = F(tr('خبز حبوب كاملة', 'Whole-grain bread'), 1, 'slice', 81, 4, 1.1, 13.8);
    const pita = F(tr('خبز بر', 'Whole wheat pita'), 1, 'piece', 170, 6.3, 1.7, 35);
    const salad = F(tr('سلطة خيار وطماطم', 'Cucumber and tomato salad'), 100, 'g', 16, 0.8, 0.2, 3.4);
    const veg = F(tr('خضار مطهوة (بروكلي وجزر)', 'Cooked vegetables (broccoli, carrot)'), 100, 'g', 40, 2, 0.4, 8);
    const chicken = F(tr('صدر دجاج مشوي', 'Grilled chicken breast'), 100, 'g', 165, 31, 3.6, 0);
    const fish = F(tr('سمك هامور مشوي', 'Grilled grouper'), 100, 'g', 118, 24.8, 1.3, 0);
    const tuna = F(tr('تونة بالماء', 'Tuna in water'), 100, 'g', 116, 25.5, 0.8, 0);
    const rice = F(tr('رز مطبوخ', 'Cooked rice'), 100, 'g', 130, 2.7, 0.3, 28.2);
    const lentils = F(tr('عدس مطبوخ', 'Cooked lentils'), 100, 'g', 116, 9, 0.4, 20.1);
    const foul = F(tr('فول مدمس', 'Cooked fava beans'), 100, 'g', 110, 7.6, 0.4, 19.7);
    const chickpeas = F(tr('حمص مسلوق', 'Cooked chickpeas'), 100, 'g', 164, 8.9, 2.6, 27.4);
    const yog = F(tr('زبادي يوناني', 'Greek yogurt'), 1, 'piece', 100, 17.3, 0.7, 6.1);
    const laban = F(tr('زبادي قليل الدسم', 'Low-fat yogurt'), 100, 'g', 63, 5.3, 1.6, 7);
    const dates = F(tr('تمر سكري', 'Sukkari dates'), 1, 'piece', 30, 0.2, 0, 7.8);
    const almonds = F(tr('لوز', 'Almonds'), 100, 'g', 579, 21, 50, 22);
    const oil = F(tr('زيت زيتون', 'Olive oil'), 1, 'tbsp', 119, 0, 13.5, 0);
    const snap = f => ({ name: f.name, unit: f.unit, per: perUnit(f) });
    const M = (name, type, data, servings = 1) => { const m = { id: 'm_' + uid(), name, photo: null, type, mode: 'items', items: data.map(([f, amt]) => ({ fid: f.id, amt, snap: snap(f) })), manual: null, servings, used: 0, last: 0 }; S.meals.push(m); return m; };
    const oatBowl = M(tr('شوفان بالحليب والموز', 'Oats with milk and banana'), 'breakfast', [[oats, 60], [milk, 250], [banana, 1]]);
    const oatYog = M(tr('زبادي يوناني بالشوفان والتوت', 'Greek yogurt with oats and berries'), 'breakfast', [[yog, 1], [oats, 40], [berries, 100]]);
    const eggs = M(tr('بيض وخبز حبوب كاملة وسلطة', 'Eggs, whole-grain bread and salad'), 'breakfast', [[egg, 2], [wgBread, 2], [salad, 100]]);
    const foulM = M(tr('فول بزيت الزيتون مع خبز البر', 'Fava beans with olive oil and pita'), 'breakfast', [[foul, 200], [oil, 0.5], [pita, 1], [salad, 100]]);
    const chickRice = M(tr('دجاج مشوي مع رز وخضار', 'Grilled chicken with rice and vegetables'), 'lunch', [[chicken, 150], [rice, 200], [veg, 150], [oil, 0.5]]);
    const fishRice = M(tr('سمك مشوي مع رز وسلطة', 'Grilled fish with rice and salad'), 'lunch', [[fish, 180], [rice, 200], [salad, 150], [oil, 0.5]]);
    const lentilM = M(tr('عدس مع خبز حبوب وزبادي', 'Lentils with whole-grain bread and yogurt'), 'dinner', [[lentils, 250], [wgBread, 1], [laban, 150]]);
    const chickpeaM = M(tr('سلطة حمص وتونة', 'Chickpea and tuna salad'), 'dinner', [[chickpeas, 150], [tuna, 100], [salad, 150], [oil, 1]]);
    const yogFruit = M(tr('زبادي يوناني مع موز', 'Greek yogurt and banana'), 'snack', [[yog, 1], [banana, 1]]);
    const appleM = M(tr('تفاحة', 'An apple'), 'snack', [[apple, 1]]);
    const datesM = M(tr('تمر وقهوة', 'Dates and coffee'), 'snack', [[dates, 3]]);
    const nutsM = M(tr('حفنة لوز', 'A handful of almonds'), 'snack', [[almonds, 25]]);
    let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const pick = a => a[Math.floor(rnd() * a.length)];
    const tk = todayKey();
    const logMeal = (k, m, type, hh, qty = 1) => {
      const d = dayGet(k, true);
      d.log.push({ id: uid(), t: tsFor(k, hh), type, kind: 'meal', ref: m.id, name: m.name, photo: null, qty, unit: null, per: mealPer(m) });
      m.used++; m.last = Math.max(m.last, tsFor(k, hh));
    };
    const mm = (lo, span) => pad(lo + Math.floor(rnd() * span));
    // Training follows an Upper/Lower + Push/Pull/Legs split with one cardio day; Thursday is rest.
    // Weights creep up week by week, and the last set sometimes falls a rep or two short.
    const EX = {
      upper: [['chest', 'mid', 'bb', 'بنش بار', 'Bench press', 3, 8, 70], ['back', 'lats', 'machine', 'سحب أمامي', 'Lat pulldown', 3, 10, 55], ['shoulders', 'front', 'db', 'ضغط كتف دنبل', 'Dumbbell shoulder press', 3, 10, 22], ['back', 'mid', 'cable', 'تجديف كيبل', 'Seated cable row', 3, 10, 50], ['arms', 'biceps', 'db', 'باي دنبل', 'Dumbbell curl', 3, 12, 12], ['arms', 'triceps', 'cable', 'تراي كيبل', 'Triceps pushdown', 3, 12, 25]],
      lower: [['legs', 'quads', 'bb', 'سكوات', 'Squat', 4, 6, 90], ['legs', 'hams', 'bb', 'رفعة رومانية', 'Romanian deadlift', 3, 8, 80], ['legs', 'quads', 'machine', 'ليق برس', 'Leg press', 3, 12, 160], ['legs', 'hams', 'machine', 'ليق كيرل', 'Leg curl', 3, 12, 45], ['legs', 'calves', 'machine', 'سمانة واقف', 'Standing calf raise', 4, 15, 60], ['core', 'abs', 'cable', 'بطن كيبل', 'Cable crunch', 3, 15, 35]],
      push: [['chest', 'upper', 'db', 'بنش مائل دنبل', 'Incline dumbbell press', 3, 10, 28], ['chest', 'mid', 'machine', 'بنش جهاز', 'Machine chest press', 3, 10, 60], ['shoulders', 'front', 'machine', 'ضغط كتف جهاز', 'Machine shoulder press', 3, 10, 40], ['shoulders', 'side', 'db', 'رفرفة جانبي', 'Lateral raise', 4, 15, 10], ['arms', 'triceps', 'cable', 'تراي فوق الراس', 'Overhead triceps extension', 3, 12, 20]],
      pull: [['back', 'lats', 'bw', 'عقلة', 'Pull-up', 3, 8, 0], ['back', 'mid', 'bb', 'تجديف بار', 'Barbell row', 3, 8, 60], ['shoulders', 'rear', 'machine', 'رفرفة خلفي جهاز', 'Reverse pec deck', 3, 15, 30], ['back', 'traps', 'db', 'ترابيس دنبل', 'Dumbbell shrug', 3, 12, 30], ['arms', 'biceps', 'bb', 'باي بار', 'Barbell curl', 3, 10, 30], ['arms', 'forearms', 'db', 'هامر', 'Hammer curl', 3, 12, 14]],
      legs: [['legs', 'quads', 'machine', 'هاك سكوات', 'Hack squat', 4, 8, 100], ['legs', 'hams', 'machine', 'ليق كيرل جالس', 'Seated leg curl', 3, 12, 50], ['legs', 'glutes', 'bb', 'هب ثرست', 'Hip thrust', 3, 10, 100], ['legs', 'quads', 'machine', 'ليق اكستنشن', 'Leg extension', 3, 12, 55], ['legs', 'calves', 'machine', 'سمانة جالس', 'Seated calf raise', 4, 15, 40]],
    };
    let wseed = 11; const wrnd = () => (wseed = wseed * 16807 % 2147483647) / 2147483647;
    const ROT = ['upper', 'lower', 'push', 'pull', 'legs', 'cardio'], skip = new Set([9, 23]), trainKeys = [];
    for (let i = 40; i >= 0; i--) { const k = addDays(tk, -i); if (!skip.has(i) && !isRest(k)) trainKeys.push(k); }
    const rotOf = {}; trainKeys.forEach((k, j) => { rotOf[k] = ROT[(((2 - (trainKeys.length - 1 - j)) % 6) + 6) % 6]; }); // today is Push
    const t0 = parseKey(addDays(tk, -40)).getTime();
    const gymDemo = (k, day, hh, mins, kcal) => {
      const wk = Math.floor((parseKey(k).getTime() - t0) / (7 * 864e5));
      const ex = EX[day].map(([g, p, eq, ar, en, n, reps, base]) => {
        const step = eq === 'db' ? 2 : 2.5, wt = base ? Math.round(base * (1 + 0.012 * wk) / step) * step : null;
        return { id: uid(), g, p, eq, name: tr(ar, en), sets: Array.from({ length: n }, (_, i) => ({ w: wt, r: Math.max(1, reps - (i === n - 1 && wrnd() > 0.5 ? 1 + Math.floor(wrnd() * 2) : 0)) })) };
      });
      const m = mins || Math.round(50 + wrnd() * 20);
      return { id: uid(), type: 'gym', t: tsFor(k, hh), mins: m, kcal: kcal || Math.round(m * 6.5 * (0.85 + wrnd() * 0.3)), name: null, day, ex };
    };
    for (let i = 40; i >= 1; i--) {
      const k = addDays(tk, -i);
      if (skip.has(i)) continue;
      const rest = isRest(k);
      logMeal(k, pick([oatBowl, oatYog, eggs, foulM]), 'breakfast', '08:' + mm(5, 45));
      logMeal(k, pick([chickRice, fishRice, chickRice, fishRice]), 'lunch', '14:' + mm(0, 50));
      logMeal(k, pick([yogFruit, appleM, datesM, nutsM]), 'snack', '17:' + mm(0, 50));
      if (rnd() > 0.08) logMeal(k, pick([lentilM, chickpeaM, eggs, lentilM]), 'dinner', '20:' + mm(0, 50), rnd() > 0.9 ? 1.25 : 1);
      if (rnd() > 0.6) logMeal(k, pick([datesM, appleM]), 'snack', '11:' + mm(0, 50));
      if (!rest && rnd() > 0.4) logMeal(k, yogFruit, 'snack', '21:' + mm(0, 30));
      const d = dayGet(k, true);
      const cups = 7 + Math.floor(rnd() * 6);
      for (let j = 0; j < cups; j++) d.water.push({ id: uid(), t: tsFor(k, pad(8 + j) + ':' + pad(Math.floor(rnd() * 59))), ml: pick([250, 330, 330, 500]) });
      if (rest) {
        if (wrnd() > 0.4) d.workouts = [{ id: uid(), type: 'walk', mins: 20 + Math.floor(wrnd() * 20), kcal: 90 + Math.round(wrnd() * 60), t: tsFor(k, '18:' + pad(Math.floor(wrnd() * 50))) }];
      } else if (rotOf[k] === 'cardio') {
        const ty = ['walk', 'bike', 'swim'][Math.floor(wrnd() * 3)], mins = Math.round(25 + wrnd() * 35), perMin = { walk: 5, bike: 9, swim: 10 }[ty];
        d.workouts = [{ id: uid(), type: ty, mins, kcal: Math.round(mins * perMin * (0.85 + wrnd() * 0.3)), t: tsFor(k, '18:' + pad(Math.floor(wrnd() * 50))) }];
      } else {
        d.workouts = [gymDemo(k, rotOf[k], '18:' + pad(Math.floor(wrnd() * 50)))];
        if (wrnd() > 0.75) d.workouts.push({ id: uid(), type: 'walk', mins: 15 + Math.floor(wrnd() * 15), kcal: 60 + Math.round(wrnd() * 40), t: tsFor(k, '07:' + pad(Math.floor(wrnd() * 30))) });
      }
      // Most days have the watch's total: about 2,250 at rest and moving around, plus the workouts;
      // a quiet day sometimes burns less than was eaten, so a few days come out as a surplus.
      if (wrnd() > 0.12) d.burn = Math.round(2250 + (d.workouts || []).reduce((a, w) => a + (w.kcal || 0), 0) + wrnd() * 650 - 400);
      if (rnd() > 0.35) d.weight = round(85.4 - (40 - i) * 0.055 + (rnd() - 0.5) * 0.5, 1); // a slow, wobbly cut
      if (wrnd() > 0.1) d.steps = Math.round(5200 + wrnd() * 4300 + (d.workouts || []).reduce((a, w) => a + (w.type === 'walk' ? (w.mins || 0) * 110 : 0), 0));
    }
    // Today
    logMeal(tk, oatBowl, 'breakfast', '08:29');
    logMeal(tk, chickRice, 'lunch', '14:31');
    logMeal(tk, appleM, 'snack', '17:05');
    const today = dayGet(tk, true);
    [['08:40', 500], ['11:15', 250], ['13:20', 330], ['16:00', 500]].forEach(([h, ml]) => today.water.push({ id: uid(), t: tsFor(tk, h), ml }));
    today.workouts = rotOf[tk] ? [gymDemo(tk, rotOf[tk], '18:10', 50, 410)] : [{ id: uid(), type: 'walk', mins: 35, kcal: 160, t: tsFor(tk, '18:10') }];
    today.burn = 3150;
    today.steps = 7240;
    today.weight = 83.2;
    const notes = [tr('أسبوع ممتاز، التزمت بالبروتين كل يوم.', 'Great week, hit protein every day.'), tr('النوم كان قليل يومين، والطاقة نزلت.', 'Two short nights, energy dipped.'), tr('عزيمة يوم السبت رفعت السعرات، غير كذا تمام.', 'A Saturday dinner out pushed calories up; otherwise solid.'), tr('تمرين قوي ورجعت للروتين بعد الإجازة.', 'Strong training, back to routine after the holiday.'), tr('ماشي تمام، أبي أزيد الكارديو.', 'Going fine, want more cardio.')];
    let ws = weekStart(addDays(tk, -7));
    for (let n = 0; n < 5; n++) {
      S.weeks[ws] = { r: [8, 6, 7, 9, 7][n], eat: [4, 3, 3, 5, 4][n], train: [5, 4, 4, 5, 3][n], sleep: [3, 2, 4, 4, 4][n], note: notes[n], t: Date.now() };
      ws = addDays(ws, -7);
    }
    save();
  }

  /* ================= Actions ================= */
  const A = {}, I = {}, C = {}, F = {};
  A.tab = el => { UI.tab = el.dataset.tab; render(); window.scrollTo(0, 0); };
  A.day = el => { UI.date = addDays(UI.date, +el.dataset.d); render(); };
  A.pickDay = el => { UI.date = el.dataset.k; render(); };
  A.week = el => { UI.date = addDays(UI.date, 7 * +el.dataset.d); render(); };
  A.expand = () => { UI.expanded = !UI.expanded; render(); };
  A.closeSheet = () => closeSheet();
  A.openAdd = () => openAdd('log');
  A.openLib = () => openAdd('manage');
  A.addType = el => {
    UI.add.type = el.dataset.v; chipOn(el);
    const s = topSheet('add'); if (!s) return;
    const label = t('addTo', { meal: t('type_' + UI.add.type) });
    const h = s.layer.querySelector('.add-title'); if (h) h.textContent = label;
    ['#qk-go', '#ai-add'].forEach(sel => { const b = s.layer.querySelector(sel); if (b && !(sel === '#qk-go' && UI.qk && UI.qk.entry)) b.textContent = label; });
  };
  A.addTab = el => { UI.add.tab = el.dataset.v; UI.add.q = ''; if (UI.add.mode === 'log') UI.addTab = el.dataset.v; refreshSheet(topSheet('add')); const f = document.getElementById(UI.add.tab === 'ai' ? 'ai-text' : UI.add.tab === 'off' ? 'off-q' : ''); if (f) f.focus(); };
  A.newMeal = () => openMealEditor(null, UI.add && UI.add.mode === 'log');
  A.editMeal = el => { const m = mealById(el.dataset.id); if (m) openMealEditor(m); };
  A.pickMeal = el => {
    const m = mealById(el.dataset.id); if (!m) return;
    if (UI.add.mode !== 'log') { openMealEditor(m); return; }
    openLog({ kind: 'meal', ref: m.id, name: m.name, photo: m.photo, per: mealPer(m), qty: 1, unit: null, type: UI.add.type });
  };
  A.newFood = () => openFoodEditor(null, UI.add && UI.add.mode === 'pick' ? 'pick' : UI.add && UI.add.mode === 'log' ? 'log' : null);
  A.editFood = el => { const f = foodById(el.dataset.id); if (f) openFoodEditor(f); };
  A.pickFoodItem = el => {
    const f = foodById(el.dataset.id); if (!f) return;
    if (UI.add.mode === 'pick') { closeSheet(); addItemToMeal(f); return; }
    if (UI.add.mode === 'manage') { openFoodEditor(f); return; }
    openLog({ kind: 'food', ref: f.id, name: f.name, photo: null, per: perUnit(f), qty: f.amt, unit: f.unit, type: UI.add.type });
  };
  A.aiDel = el => { UI.ai.items.splice(+el.dataset.i, 1); UI.ai.mealName = UI.ai.items.map(i => i.name).join('، '); refreshAdd(); };
  A.aiAdd = () => {
    const st = UI.ai, type = UI.add.type; if (!st || !st.items.length) return;
    const d = dayGet(UI.date, true), ts = nowFor(UI.date);
    if (st.saveMeal) {
      const tot = r4(sum4(st.items.map(i => i.tot))), name = (st.mealName || '').trim() || st.items.map(i => i.name).join('، ');
      const m = { id: 'm_' + uid(), name, photo: null, type, mode: 'manual', items: [], manual: tot, servings: 1, used: 1, last: Date.now() };
      S.meals.push(m);
      d.log.push({ id: uid(), t: ts, type, kind: 'meal', ref: m.id, name, photo: null, qty: 1, unit: null, per: tot });
    } else {
      st.items.forEach((it, i) => {
        if (it.kind === 'food' || it.kind === 'meal') d.log.push({ id: uid(), t: ts + i, type, kind: it.kind, ref: it.ref, name: it.name, photo: null, qty: it.qty, unit: it.kind === 'food' ? it.unit : null, per: clone(it.per) });
        else { const q = aiLabel(it); d.log.push({ id: uid(), t: ts + i, type, kind: 'quick', ref: null, name: q ? `${it.name} (${q})` : it.name, photo: null, qty: 1, unit: null, per: it.tot }); }
      });
    }
    save(); closeAll(); UI.tab = 'home'; render();
    toast(t(st.saveMeal ? 'addedSaved' : 'added', { meal: t('type_' + type) }));
  };
  A.aiNewFood = el => openFoodEditor(null, 'ai', el.dataset.q.replace(/^\s*\d+(\.\d+)?\s*/, ''));
  A.aiOff = el => { const q = el.dataset.q.replace(/\d+(\.\d+)?/g, ' ').replace(/\s+/g, ' ').trim(); UI.add.tab = 'off'; UI.addTab = 'off'; UI.off = { q, state: '', items: [] }; refreshSheet(topSheet('add')); runOff(q); };
  A.offPick = el => { const f = UI.off.items[+el.dataset.i]; if (f) openOffFood(f); };
  A.scan = () => openScan();
  A.lgSet = el => { UI.lg.qty = el.dataset.v; const i = document.getElementById('lg-qty'); if (i) i.value = el.dataset.v; updateLog(); };
  A.lgStep = el => { const v = Math.max(0.5, round((num(UI.lg.qty) || 0) + +el.dataset.d, 2)); UI.lg.qty = fmtIn(v); const i = document.getElementById('lg-qty'); if (i) i.value = UI.lg.qty; updateLog(); };
  A.lgType = el => { UI.lg.type = el.dataset.v; chipOn(el); const b = document.getElementById('lg-save'); if (b && !UI.lg.entry) b.textContent = t('addTo', { meal: t('type_' + UI.lg.type) }); };
  A.saveLog = () => saveLog();
  A.deleteEntry = el => deleteEntry(el.dataset.id);
  A.editEntry = el => {
    const e = dayGet(UI.date).log.find(x => x.id === el.dataset.id); if (!e) return;
    if (e.kind === 'quick') {
      UI.add = { mode: 'log', type: e.type, tab: 'manual', q: '' };
      UI.qk = { entry: e, name: e.name, p: fmtIn(e.per.p), f: fmtIn(e.per.f), c: fmtIn(e.per.c), k: fmtIn(e.per.k), photo: e.photo, photoData: null, photoRemoved: false, save: false };
      openSheet(() => `<div class="sh-head"><h2>${T('editEntry')}</h2>${closeBtn()}</div>${typeChips(UI.add.type, 'addType')}${quickForm(true)}`, { kind: 'add' });
      return;
    }
    openLog({ kind: e.kind, ref: e.ref, name: e.name, photo: e.photo, per: e.per, qty: e.qty, unit: e.unit, entry: e });
  };
  A.removePhoto = el => { const st = UI[el.dataset.key]; st.photoData = null; st.photoRemoved = true; refreshSheet(); };
  A.meType = el => { UI.me.type = UI.me.type === el.dataset.v ? null : el.dataset.v; refreshMealEditor(); };
  A.meMode = el => { UI.me.mode = el.dataset.v; refreshMealEditor(); };
  A.meAdd = () => openAdd('pick');
  A.meDel = el => { UI.me.items.splice(+el.dataset.i, 1); refreshMealEditor(); };
  A.deleteMeal = async el => {
    const m = mealById(el.dataset.id); if (!m) return;
    if (!(await confirmBox({ title: t('deleteQ', { name: m.name }), body: t('deleteMealBody'), ok: t('delete') }))) return;
    S.meals = S.meals.filter(x => x.id !== m.id); save(); gcPhotos();
    closeSheet(); afterLibraryChange(); toast(t('deleted'));
  };
  A.deleteFood = async el => {
    const f = foodById(el.dataset.id); if (!f) return;
    if (!(await confirmBox({ title: t('deleteQ', { name: f.name }), body: t('deleteFoodBody'), ok: t('delete') }))) return;
    S.meals.forEach(m => (m.items || []).forEach(it => { if (it.fid === f.id) it.snap = { name: f.name, unit: f.unit, per: perUnit(f) }; }));
    S.foods = S.foods.filter(x => x.id !== f.id); save();
    closeSheet(); afterLibraryChange(); toast(t('deleted'));
  };
  A.addWater = el => addWater(+el.dataset.ml);
  A.delWater = el => { const d = dayGet(UI.date); d.water = d.water.filter(w => w.id !== el.dataset.id); save(); render(); };
  A.wType = el => { UI.wkType = el.dataset.v; render(); };
  A.wkDay = el => { UI.wkDay = quickDay(UI.date) === el.dataset.v ? null : el.dataset.v; render(); };
  A.delWorkout = el => {
    const k = UI.date, d = dayGet(k), list = d.workouts || [], i = list.findIndex(w => w.id === el.dataset.id); if (i < 0) return;
    const [w] = list.splice(i, 1); save(); render();
    toast(t('workoutRemoved'), { label: t('undo'), fn: () => { const d2 = dayGet(k, true); d2.workouts = d2.workouts || []; d2.workouts.push(w); save(); render(); } });
  };
  A.openGym = el => openGym(el.dataset.id || null);
  A.gymDone = () => closeSheet();
  A.gymDay = el => { const w = gymCur(); if (!w) return; w.day = w.day === el.dataset.v ? null : el.dataset.v; save(); refreshGym(); };
  A.gymRepeat = () => {
    const w = gymCur(), src = w && gymRepeatSource(w); if (!src) return;
    w.ex = src.w.ex.filter(e => validSets(e).length).map(e => ({ id: uid(), g: e.g, p: e.p, eq: e.eq || null, name: e.name || null, sets: validSets(e).map(s => ({ w: s.w || null, r: s.r || null })) }));
    UI.gym.adding = false; save(); refreshGym('#gym-add');
    toast(t('gymRepeated', { n: tn('n_ex', w.ex.length) }));
  };
  A.gymAddOpen = () => {
    const w = gymCur(); if (!w) return;
    startAdding(w); refreshGym(UI.gym.g ? `[data-act=gymG][data-v="${UI.gym.g}"]` : '[data-act=gymG]');
    const p = document.getElementById('gx-add'); if (p) p.scrollIntoView({ block: 'nearest' });
  };
  A.gymAddCancel = () => { UI.gym.adding = false; refreshGym('#gym-add'); };
  A.gymG = el => { const g = UI.gym; if (g.g !== el.dataset.v) { g.g = el.dataset.v; g.p = MUSCLES[g.g][0]; } refreshGym(); };
  A.gymP = el => { UI.gym.p = el.dataset.v; chipOn(el); };
  A.gymEq = el => { UI.gym.eq = UI.gym.eq === el.dataset.v ? null : el.dataset.v; refreshGym(); };
  A.gymAddEx = () => {
    const g = UI.gym, w = gymCur(); if (!w || !g.g) return;
    addExercise(w, { g: g.g, p: g.p || MUSCLES[g.g][0], eq: g.eq, name: (g.name || '').trim().slice(0, 40) || null });
  };
  A.gymPick = el => { const x = UI.gym.mine[+el.dataset.i], w = gymCur(); if (x && w) addExercise(w, x.e, x.sets); };
  A.gymDelEx = el => {
    const w = gymCur(); if (!w) return;
    const i = w.ex.findIndex(e => e.id === el.dataset.id); if (i < 0) return;
    const [e] = w.ex.splice(i, 1); save(); refreshGym('#gym-add');
    toast(t('exRemoved', { name: exTitle(e) }), { label: t('undo'), fn: () => { const w2 = gymCur(); if (!w2) return; w2.ex.splice(Math.min(i, w2.ex.length), 0, e); save(); refreshGym(); } });
  };
  A.gymAddSet = el => {
    const w = gymCur(), e = w && w.ex.find(x => x.id === el.dataset.id); if (!e) return;
    const last = e.sets[e.sets.length - 1];
    e.sets.push(last ? { w: last.w, r: last.r } : { w: null, r: null });
    save(); refreshGym();
  };
  A.gymDelSet = el => {
    const w = gymCur(), e = w && w.ex.find(x => x.id === el.dataset.ex); if (!e) return;
    e.sets.splice(+el.dataset.i, 1);
    if (!e.sets.length) e.sets.push({ w: null, r: null }); // keep a row to type into
    save(); refreshGym();
  };
  A.openWeight = () => openWeight();
  A.delWeight = el => { const d = S.days[el.dataset.k]; if (d) d.weight = null; save(); render(); refreshSheet(topSheet('weight')); };
  A.dmode = el => { UI.dash.mode = el.dataset.v; readouts = {}; render(); };
  A.period = el => { UI.dash.anchor = periodShift(UI.dash.mode, UI.dash.anchor, +el.dataset.d); readouts = {}; render(); };
  A.selCol = el => {
    const id = el.dataset.c, i = +el.dataset.i; readouts[id] = i;
    el.parentElement.querySelectorAll('.col').forEach(c => c.classList.toggle('sel', c === el));
    const r = document.getElementById('ro-' + id); if (r && CHARTS[id]) r.innerHTML = readoutHTML(CHARTS[id].pts[i], CHARTS[id].fmtV);
  };
  A.print = () => printReport();
  A.openCi = el => openCheckin(el.dataset.ws);
  A.ciR = el => {
    UI.ci.r = +el.dataset.v;
    el.parentElement.querySelectorAll('.rc').forEach(c => { const on = +c.dataset.v <= UI.ci.r; c.classList.toggle('on', on); c.setAttribute('aria-checked', +c.dataset.v === UI.ci.r); });
    const w = document.getElementById('ci-word'); if (w) w.textContent = `${UI.ci.r}/10${t('sep')}${rateWord(UI.ci.r)}`;
  };
  A.ciSub = el => {
    const k = el.dataset.k, v = +el.dataset.v; UI.ci[k] = UI.ci[k] === v ? 0 : v;
    el.parentElement.querySelectorAll('.sdot').forEach(c => { c.classList.toggle('on', +c.dataset.v <= UI.ci[k]); c.setAttribute('aria-checked', +c.dataset.v === UI.ci[k]); });
  };
  A.ciSave = () => {
    const c = UI.ci;
    if (!c.r) { toast(t('pickRating')); return; }
    S.weeks[c.ws] = { r: c.r, eat: c.eat, train: c.train, sleep: c.sleep, note: c.note.trim(), t: Date.now() };
    save(); closeSheet(); render(); toast(t('ratingSaved'));
  };
  A.ciClear = async () => {
    if (!(await confirmBox({ title: t('clearRatingQ'), body: t('clearRatingBody'), ok: t('clear') }))) return;
    delete S.weeks[UI.ci.ws]; save(); closeSheet(); render();
  };
  A.openCalc = () => openSheet(renderCalc, { kind: 'calc' });
  A.profSeg = el => { S.profile.sex = el.dataset.v; save(); chipOn(el); updateCalc(); };
  A.goalSeg = el => { S.profile.goal = el.dataset.v; save(); refreshSheet(topSheet('calc')); };
  A.ppk = el => { UI.calc.ppk = +el.dataset.v; chipOn(el); updateCalc(); };
  A.fatPct = el => { UI.calc.fat = +el.dataset.v; chipOn(el); updateCalc(); };
  A.calcUse = () => {
    const r = calcTargets(); if (!r) return;
    Object.assign(S.goals, { p: r.p, f: r.f, c: r.c, k: r.k }); S.settings.autoKcal = true;
    save(); closeSheet(); render(); toast(t('targetsSet'));
  };
  A.restDay = el => {
    const n = +el.dataset.v, rd = S.settings.restDays;
    S.settings.restDays = rd.includes(n) ? rd.filter(x => x !== n) : [...rd, n].sort();
    save(); chipOn(el, true);
  };
  A.aiProv = el => {
    const a = S.settings.ai; a.provider = el.dataset.v;
    if (a.provider === 'anthropic' && !a.model) a.model = AI_MODEL;
    save(); const c = document.getElementById('ai-card'); if (c) c.innerHTML = `<h2 class="ch">${spr('sparkle', 'spr c-k')}${T('aiTitle')}</h2>${aiForm()}`;
  };
  A.lang = el => { S.settings.lang = el.dataset.v; save(); toastOff(); render(); };
  A.install = async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch (e) { /* ignore */ } installEvt = null; render(); };
  A.exportFile = async () => {
    const name = `qoot-backup-${todayKey()}.json`;
    if (!SERVER && CL.state !== 'none') { // the Claude link: files go through the platform's save prompt
      if (!DL) { toast(t('fileUnavailable')); return; }
      try { await DL.save({ filename: name, data: backupJSON() }); backedUp(); toast(t('backupSaved')); if (UI.tab === 'home' && !sheets.length) render(); }
      catch (e) { if (e && e.code !== 'declined') toast(t(e.code === 'host_unavailable' ? 'fileHostNo' : e.code === 'rate_limited' ? 'fileBusy' : 'fileUnavailable')); }
      return;
    }
    const blob = new Blob([backupJSON()], { type: 'application/json' }), url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
    backedUp(); if (UI.tab === 'home' && !sheets.length) render();
  };
  A.exportCopy = async () => { try { await navigator.clipboard.writeText(backupJSON()); backedUp(); toast(t('copiedData')); if (UI.tab === 'home' && !sheets.length) render(); } catch (e) { toast(t('copyFailed')); } };
  A.hideInstall = () => { try { localStorage.setItem(INSTALL_KEY, '1'); } catch (e) { /* storage blocked */ } render(); };
  A.snoozeBackup = () => { backedUp(); render(); };
  A.copyRescue = async () => { try { await navigator.clipboard.writeText(localStorage.getItem(RESCUE_KEY) || ''); toast(t('copiedData')); } catch (e) { toast(t('copyFailed')); } };
  A.importData = () => openImport();
  A.openConflicts = () => openSheet(renderConflicts, { kind: 'conflicts', cls: 'tall' });
  A.cfUse = el => settleConflict(el.dataset.id, true);
  A.cfDrop = el => settleConflict(el.dataset.id, false);
  A.doImport = () => { const el = document.getElementById('imp-text'); doImport(el ? el.value : ''); };
  A.reset = async () => {
    if (!(await confirmBox({ title: t('resetQ'), body: t('resetBody'), ok: t('resetDo') }))) return;
    if (S.demo) { await leaveDemo(); return; } // only the sample data: never erases an account
    const lng = S.settings.lang; S = defaultState(); S.settings.lang = lng;
    const later = CL.rec && (CL.state !== 'on' || navigator.onLine === false);
    cloudWipe(later); save(); await gcPhotos(); UI.tab = 'home'; UI.date = todayKey(); render(); window.scrollTo(0, 0); toast(t(later ? 'resetLater' : 'resetDone'));
  };
  const endOnboard = () => { S.onboarded = true; UI.obStep = 1; save(); UI.tab = 'home'; UI.date = todayKey(); render(); window.scrollTo(0, 0); };
  A.finishOnboard = () => {
    if (S.settings.trackAsked) { endOnboard(); return; }
    UI.trackBefore = clone(S.settings.track); UI.obStep = 2; render(); window.scrollTo(0, 0);
  };
  A.trackDone = () => { S.settings.trackAsked = true; endOnboard(); };
  // Skipping keeps things as they were before this step: the choices made on it are dropped.
  A.trackSkip = () => { if (UI.trackBefore) S.settings.track = UI.trackBefore; S.settings.trackAsked = true; endOnboard(); };
  A.trackBack = () => { UI.obStep = 1; render(); window.scrollTo(0, 0); };
  A.openTrackSettings = () => { UI.tab = 'settings'; render(); const c = document.getElementById('track-card'); if (c) c.scrollIntoView({ block: 'start' }); };
  A.openStepsGoal = () => openStepsGoal();
  A.openEod = () => openEod();
  A.eodNext = () => { const e = UI.eod; if (e && eodCheck(e)) eodGo(e.i + 1); };
  A.eodPrev = () => { const e = UI.eod; if (e) eodGo(e.i - 1); };
  A.eodSkip = () => { const e = UI.eod; if (!e) return; eodReset(e, e.list[e.i]); if (e.i === e.list.length - 1) eodSave(); else eodGo(e.i + 1); };
  A.eodSave = () => eodSave();
  A.eodType = el => { const e = UI.eod; if (!e) return; e.ty = el.dataset.v; refreshSheet(topSheet('eod')); };
  A.eodEditW = el => {
    const e = UI.eod, w = e && e.ws.find(x => x.id === el.dataset.id); if (!w) return;
    Object.assign(e, { edit: w.id, ty: w.type, mins: w.mins ? String(w.mins) : '', kcal: w.kcal ? String(w.kcal) : '', name: w.name || '', err: '' });
    refreshSheet(topSheet('eod')); const f = document.getElementById('eod-kcal'); if (f) f.focus();
  };
  A.eodCancelEdit = () => { const e = UI.eod; if (!e) return; Object.assign(e, { edit: null, mins: '', kcal: '', name: '' }); refreshSheet(topSheet('eod')); };
  A.eodDelW = el => {
    const e = UI.eod; if (!e) return; const id = el.dataset.id;
    e.ws = e.ws.filter(w => w.id !== id); if (e.ws0.some(w => w.id === id)) e.del.push(id);
    if (e.edit === id) Object.assign(e, { edit: null, mins: '', kcal: '', name: '' });
    refreshSheet(topSheet('eod'));
  };
  I.eodIn = el => {
    const e = UI.eod; if (!e) return; e[el.dataset.k] = el.value;
    if (e.err) { e.err = ''; const er = document.getElementById('eod-err'); if (er) er.textContent = ''; }
    if (el.dataset.k === 'steps') { const p = document.getElementById('eod-steps-p'); if (p) p.innerHTML = eodStepsProg(e); }
    if (el.dataset.k === 'burn') { const p = document.getElementById('eod-bal'); if (p) p.innerHTML = eodBal(e); }
  };
  A.stepsPreset = el => { const i = document.getElementById('steps-goal'); if (i) i.value = el.dataset.v; chipOn(el); };
  // A signed-out person's own data can still be on this device, waiting for their next sign-in. The tour
  // sets it aside and gives it back at the end, so sample data never replaces it.
  A.demo = () => {
    flushSave();
    if (real() || unsent()) { try { localStorage.setItem(ASIDE_KEY, disk.pack()); } catch (e) { toast(t('storageWarn')); return; } }
    CL.rec = null; seedDemo(); UI.tab = 'home'; UI.date = todayKey(); render(); window.scrollTo(0, 0);
  };
  A.endDemo = async () => {
    if (await confirmBox({ title: t('demoStartQ'), body: t('demoStartBody'), ok: t('demoClear') })) await leaveDemo();
  };
  // Puts back what the tour set aside, with its sync record. False when there is nothing.
  function takeAside() {
    const lng = S.settings.lang; let kept = null;
    try { kept = JSON.parse(localStorage.getItem(ASIDE_KEY) || 'null'); } catch (e) { /* nothing usable */ }
    if (!kept) return false;
    S = migrate(kept); S.settings.lang = lng; CL.rec = (kept._sync && kept._sync.rec) || null; disk.write();
    if (!disk.full) localStorage.removeItem(ASIDE_KEY);
    return true;
  }
  async function leaveDemo() {
    const lng = S.settings.lang; if (!takeAside()) { S = defaultState(); S.settings.lang = lng; }
    if (!CL.rec && CL.uid) CL.rec = recLoad(CL.uid); save(); if (CL.uid) cloudSync();
    scheduleRemind(); await gcPhotos(); UI.tab = 'home'; UI.date = todayKey(); render(); window.scrollTo(0, 0);
  }
  A.authMode = el => {
    if (ACC.mode === 'reset') endReset();
    ACC.mode = el.dataset.v; ACC.say = null;
    if (ACC.user && !needAuth() && !CL.uid) serverSync(); else render();
    const f = document.getElementById('auth-email'); if (f && ACC.mode !== 'login') f.focus();
  };
  F.authLogin = () => authDo('/api/login', { email: authVal('auth-email'), password: authVal('auth-pw') }, j => signedIn(j.user));
  F.authSignup = () => authDo('/api/signup', { name: authVal('auth-name'), email: authVal('auth-email'), password: authVal('auth-pw') }, j => signedIn(j.user, true));
  F.authForgot = () => authDo('/api/forgot', { email: authVal('auth-email'), lang: lang() }, () => authMsg(() => t('authForgotSent'), true));
  F.authReset = () => authDo('/api/reset', { token: ACC.reset, password: authVal('auth-pw') }, j => { document.querySelector('.auth [autocomplete=username]').value = j.user.email; signedIn(j.user); setTimeout(() => toast(t('authResetDone')), 60); });
  A.loadAgain = () => { CL.tries = 0; cloudAgain(); render(); };
  A.loadSkip = () => { CL.load = false; CL.late = true; render(); window.scrollTo(0, 0); };
  A.logout = async () => {
    flushSave();
    if (CL.state === 'on') { clearTimeout(CL.timer); await cloudFlush(); }
    for (let said = ''; ;) { // asked again if another tab changed the answer meanwhile
      const pending = pendingDocs().length > 0, wipe = !!CL.rec && CL.rec.wipe, n = myPhotos().length;
      const body = [wipe && t('logoutWipe'), pending && t('logoutPending'), !wipe && !pending && t('logoutBody'), n && t('logoutPhotos', { n: fmt(n) })].filter(Boolean).join(' ');
      if (body === said) break;
      said = body;
      const more = n ? `<div class="sh-actions"><button type="button" class="btn grow" data-act="exportFile">${spr('download')}<span>${T('exportFile')}</span></button></div>` : '';
      if (!(await confirmBox({ title: t('logoutQ'), body, more, ok: t('logout') })) || syncLater() === false) return; // false: another tab signed in as someone else
    }
    clearLocal(); try { localStorage.setItem(BYE_KEY, '1'); } catch (e) { /* storage blocked */ }
    forgetUser(); ACC.busy = true; authLock(); // no sign-in until the server answered: it would end the new session
    const slow = setTimeout(() => authMsg(() => t('loggingOut'), true), 700);
    await sayBye(true); clearTimeout(slow); ACC.busy = false; authLock(); authMsg(null);
  };
  A.openPw = () => openSheet(() => `<form class="acct" data-submit="changePw" novalidate><div class="sh-head"><h2>${T('changePw')}</h2>${closeBtn()}</div>
      ${userField(ACC.user.email)}${pwField('pw-cur', 'current-password', 'authCurrentPassword')}${pwField('pw-new', 'new-password', 'authNewPassword')}<p class="fine">${T('authPwHint')}</p>
      <p class="err" id="pw-err" role="alert"></p><div class="sh-actions"><button type="submit" class="btn primary grow">${T('save')}</button></div></form>`, { kind: 'pw', onMount: l => l.querySelector('#pw-cur').focus() });
  F.changePw = () => authDo('/api/password', { current: authVal('pw-cur'), password: authVal('pw-new') }, j => { setUser(j.user); if (topSheet('pw')) closeSheet(); toast(t('pwChanged')); });
  A.openDelAcct = () => openSheet(() => `<form class="acct" data-submit="deleteAccount" novalidate><div class="sh-head"><h2>${T('deleteAccountQ')}</h2>${closeBtn()}</div>
      <p>${T('deleteAccountBody')}</p>
      ${ACC.user && ACC.user.google && ACC.user.deletePassword ? `<p class="fine">${T('deleteLinked')}</p><button type="button" class="btn link" data-act="deleteReset">${T('authForgotDo')}</button>` : ''}
      ${ACC.user && (ACC.user.password || ACC.user.deletePassword) ? pwField('del-pw', 'current-password', 'authCurrentPassword') : ''}
      <p class="err" id="del-err" role="alert"></p><div class="sh-actions"><button type="submit" class="btn danger-fill grow">${T('deleteAccountDo')}</button></div></form>`, { kind: 'delacct', cls: 'small' });
  A.deleteReset = () => authDo('/api/forgot', { email: ACC.user.email, lang: lang() }, () => authMsg(() => t('deleteResetSent'), true));
  F.deleteAccount = () => authDo('/api/account', { password: authVal('del-pw') }, () => {
    try { // another tab may hold something of it, or set it aside when it sees this
      const all = JSON.parse(localStorage.getItem(HELD_KEY) || '{}'); delete all[ACC.user.id]; localStorage.setItem(GONE_KEY, ACC.user.id);
      if (Object.keys(all).length) localStorage.setItem(HELD_KEY, JSON.stringify(all)); else localStorage.removeItem(HELD_KEY);
    } catch (e) { /* storage blocked */ }
    clearLocal(); forgetUser(); setTimeout(() => toast(t('accountDeleted')), 60); }, 'DELETE');
  A.confirmYes = () => { if (confirmYes) confirmYes(); };
  A.confirmNo = () => closeSheet();
  A.toastAct = () => { const fn = toastFn; toastFn = null; toastEl.classList.remove('show'); if (fn) fn(); };

  function addWater(ml) {
    if (!(ml > 0)) return;
    const k = UI.date, d = dayGet(k, true), w = { id: uid(), t: nowFor(k), ml: Math.round(ml) };
    d.water.push(w); save(); render();
    toast(t('waterAdded', { n: fmt(ml) }), { label: t('undo'), fn: () => { const dd = dayGet(k); dd.water = dd.water.filter(x => x.id !== w.id); save(); render(); } });
  }
  function afterLibraryChange() { if (topSheet('add')) refreshAdd(); render(); }
  function updateCalc() { const o = document.getElementById('calc-out'); if (o) o.innerHTML = calcOut(calcTargets()); }
  function updateGoalK() { const el = document.getElementById('goal-k'); if (el && S.settings.autoKcal) el.value = fmtIn(goals().k); }

  I.addQ = el => {
    UI.add.q = el.value;
    const a = UI.add, box = document.getElementById('saved-list'); if (!box) return;
    box.innerHTML = savedList(a.mode === 'pick' ? [] : S.meals.filter(m => !a.q || matches(a.q, m.name)).sort((x, y) => (y.last || 0) - (x.last || 0)), S.foods.filter(f => !a.q || matches(a.q, f.name)).sort((x, y) => x.name.localeCompare(y.name, loc())));
  };
  I.aiText = el => { UI.ai.text = el.value; };
  I.aiName = el => { UI.ai.mealName = el.value; };
  I.offQ = el => { UI.off.q = el.value; };
  I.aiSet = el => { S.settings.ai[el.dataset.k] = el.value.trim(); save(); };
  I.lgQty = el => { UI.lg.qty = el.value; updateLog(); };
  I.lgTime = el => { UI.lg.time = el.value; };
  I.qkName = el => { UI.qk.name = el.value; };
  I.mac = el => {
    const st = UI[el.dataset.key] || {}, o = el.dataset.key === 'me' ? st.manual : st;
    o[el.dataset.k] = el.value;
    const kIn = document.getElementById(el.dataset.key + '-k');
    if (kIn) kIn.placeholder = fmt(kcalOf({ p: num(o.p) || 0, c: num(o.c) || 0, f: num(o.f) || 0 }));
    if (el.dataset.key === 'me') { const s = document.getElementById('me-sum'); if (s) s.innerHTML = meSummary(); }
  };
  I.meName = el => { UI.me.name = el.value; };
  I.meSv = el => { UI.me.servings = el.value; const s = document.getElementById('me-sum'); if (s) s.innerHTML = meSummary(); };
  I.meAmt = el => {
    const it = UI.me.items[+el.dataset.i]; if (!it) return;
    it.amt = el.value;
    const k = document.getElementById('me-k-' + el.dataset.i); if (k) k.textContent = fmt(mul(itemPer(it), num(it.amt) || 0).k);
    const s = document.getElementById('me-sum'); if (s) s.innerHTML = meSummary();
  };
  I.feName = el => { UI.fe.name = el.value; };
  I.feAmt = el => { UI.fe.amt = el.value; };
  I.ciNote = el => { UI.ci.note = el.value; };
  I.goal = el => {
    const v = num(el.value), k = el.dataset.k;
    if (!(isFinite(v) && v >= 0)) return;
    S.goals[k] = v; save();
    if (k !== 'k') updateGoalK();
  };
  I.wkMins = el => { UI.wkMins = el.value; };
  I.wkKcal = el => { UI.wkKcal = el.value; };
  I.wkName = el => { UI.wkName = el.value; };
  I.burnIn = el => { UI.burnIn = { k: UI.date, v: el.value }; };
  I.stepsIn = el => { UI.stepsIn = { k: UI.date, v: el.value }; };
  I.stepsGoal = el => { const v = num(el.value); if (v >= 500 && v <= 100000) { S.goals.steps = Math.round(v); save(); } };
  I.gymSet = el => {
    const w = gymCur(), e = w && w.ex.find(x => x.id === el.dataset.ex), s = e && e.sets[+el.dataset.i]; if (!s) return;
    const v = num(el.value);
    s[el.dataset.f] = v > 0 ? (el.dataset.f === 'r' ? Math.round(v) : round(v, 2)) : null;
    saveSoon();
  };
  I.gymMeta = el => { const w = gymCur(); if (!w) return; const v = num(el.value); w[el.dataset.k] = v > 0 ? Math.round(v) : null; saveSoon(); };
  I.gymExName = el => { UI.gym.name = el.value; };
  I.userName = el => { S.settings.name = el.value.trim(); save(); };
  I.prof = el => { const v = num(el.value); if (isFinite(v) && v > 0) { S.profile[el.dataset.k] = v; save(); updateCalc(); } };

  C.dateInput = el => { if (/^\d{4}-\d{2}-\d{2}$/.test(el.value)) { UI.date = el.value; render(); } };
  // Turning a choice off only hides it: logged workouts, watch totals and steps stay as they are.
  C.track = el => {
    const k = el.dataset.k; if (!(k in track())) return;
    S.settings.track[k] = el.checked; save();
    const y = window.scrollY; render(); window.scrollTo(0, y);
    const again = document.querySelector(`[data-ch=track][data-k=${k}]`); if (again) again.focus({ preventScroll: true });
  };
  // The reminder asks for notification permission only when it's turned on, and works inside the app without it.
  C.remind = async el => {
    S.settings.remind.on = el.checked; save();
    if (el.checked && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (err) { /* stays in-app */ } }
    scheduleRemind();
    const y = window.scrollY; render(); window.scrollTo(0, y);
    const again = document.querySelector('[data-ch=remind]'); if (again) again.focus({ preventScroll: true });
  };
  C.remindTime = el => { if (/^([01]\d|2[0-3]):[0-5]\d$/.test(el.value)) { S.settings.remind.time = el.value; save(); scheduleRemind(); } };
  C.autoKcal = el => {
    S.settings.autoKcal = el.checked;
    if (!el.checked) S.goals.k = goals().k || S.goals.k;
    save();
    const k = document.getElementById('goal-k'); if (k) { k.readOnly = el.checked; k.value = fmtIn(el.checked ? goals().k : S.goals.k); }
  };
  C.weekStart = el => {
    S.settings.weekStart = +el.value; save();
    const s = el.closest('.card'); if (s) { s.innerHTML = `<h2 class="ch">${T('weekTitle')}</h2>${weekForm()}`; const sel = document.getElementById('week-start'); if (sel) sel.focus(); }
  };
  C.prof = el => { S.profile[el.dataset.k] = +el.value; save(); updateCalc(); };
  C.feUnit = el => { UI.fe.unit = el.value; };
  C.qkSave = el => { UI.qk.save = el.checked; };
  C.aiSave = el => { UI.ai.saveMeal = el.checked; refreshAdd(); };
  C.lgSaveFood = el => { UI.lg.saveFood = el.checked; };
  C.photo = async el => {
    const file = el.files && el.files[0], st = UI[el.dataset.key];
    if (!file || !st) return;
    try { st.photoData = await processImage(file); st.photoRemoved = false; refreshSheet(); } catch (e) { toast(t('photoFailed')); }
  };
  C.impFile = async el => { const f = el.files && el.files[0]; if (f) doImport(await f.text()); };

  F.customWater = form => { const v = num(form.elements.ml.value); if (v > 0 && v <= 5000) addWater(v); else form.elements.ml.focus(); };
  // The watch total is one number per day, replaced each time (it grows as the day goes on). Empty clears it.
  F.setBurn = () => {
    const k = UI.date, had = burnOf(k), raw = UI.burnIn && UI.burnIn.k === k ? UI.burnIn.v : String(had || ''), v = num(raw);
    if (!(v > 0) && !had) { const el = document.getElementById('burn-in'); if (el) el.focus(); return; }
    if (v > 20000) { toast(t('burnTooBig')); return; }
    const d = dayGet(k, true);
    d.burn = v > 0 ? Math.round(v) : null; UI.burnIn = null;
    save(); render();
    toast(t(!d.burn ? 'burnCleared' : d.burn < 1000 ? 'burnLow' : 'burnSaved'));
  };
  // The day's steps are one number, replaced each time (a watch's count grows through the day). Empty clears it.
  F.setSteps = () => {
    const k = UI.date, had = stepsOf(k), raw = UI.stepsIn && UI.stepsIn.k === k ? UI.stepsIn.v : String(had || ''), v = num(raw);
    if (!(v > 0) && !had) { const el = document.getElementById('steps-in'); if (el) el.focus(); return; }
    if (v > 100000) { toast(t('stepsTooBig')); return; }
    const d = dayGet(k, true);
    d.steps = v > 0 ? Math.round(v) : null; UI.stepsIn = null;
    save(); render();
    toast(t(d.steps ? 'stepsSaved' : 'stepsCleared'));
  };
  F.saveStepsGoal = form => {
    const el = document.getElementById('steps-goal'), v = num(el ? el.value : ''), err = document.getElementById('steps-goal-err');
    if (!(v >= 500 && v <= 100000)) { if (err) err.textContent = t('stepsGoalBad'); if (el) el.focus(); return; }
    S.goals.steps = Math.round(v); save(); closeSheet(); render(); toast(t('stepsGoalSaved'));
  };
  // An activity added (or changed) inside "End of day" waits in the review until the day is saved.
  F.eodAddW = () => {
    const e = UI.eod; if (!e) return;
    const kcal = num(e.kcal), mins = num(e.mins);
    if (!(kcal > 0 && kcal <= 5000)) { e.err = t('eodKcalNeed'); refreshSheet(topSheet('eod')); const f = document.getElementById('eod-kcal'); if (f) f.focus(); return; }
    const vals = { mins: mins > 0 ? Math.round(mins) : null, kcal: Math.round(kcal) };
    const ed = e.edit && e.ws.find(w => w.id === e.edit);
    if (ed) Object.assign(ed, vals, ed.type === 'gym' ? {} : { type: e.ty, name: e.ty === 'other' ? (e.name || '').trim().slice(0, 40) || null : null });
    else {
      const w = Object.assign({ id: uid(), type: e.ty, t: nowFor(e.k), name: e.ty === 'other' ? (e.name || '').trim().slice(0, 40) || null : null }, vals);
      if (w.type === 'gym') Object.assign(w, { day: null, ex: [] });
      e.ws.push(w);
    }
    Object.assign(e, { edit: null, mins: '', kcal: '', name: '', err: '' });
    refreshSheet(topSheet('eod'));
  };
  F.addWorkout = form => {
    const kcal = num(UI.wkKcal);
    if (!(kcal > 0)) { const el = document.getElementById('wk-kcal'); if (el) el.focus(); return; }
    const mins = num(UI.wkMins), k = UI.date, type = UI.wkType || lastWorkoutType() || 'walk';
    const w = { id: uid(), type, mins: mins > 0 ? Math.round(mins) : null, kcal: Math.round(kcal), name: (UI.wkName || '').trim().slice(0, 40) || null, t: nowFor(k) };
    if (type === 'gym') Object.assign(w, { name: null, day: quickDay(k) || null, ex: [] });
    const d = dayGet(k, true);
    d.workouts = d.workouts || [];
    d.workouts.push(w);
    UI.wkMins = ''; UI.wkKcal = ''; UI.wkName = ''; UI.wkDay = undefined;
    save(); render(); toast(t(type === 'gym' ? 'gymSaved' : 'workoutSaved'));
  };
  F.saveWeight = form => {
    const v = num(form.elements.w.value), err = document.getElementById('wt-err');
    if (!(v >= 25 && v <= 350)) { if (err) err.textContent = t('weightBad'); form.elements.w.focus(); return; }
    dayGet(UI.date, true).weight = round(v, 1); save(); closeSheet(); render(); toast(t('weightSaved'));
  };
  F.aiRun = () => { if (!UI.ai.busy) runAI(); };
  F.offSearch = form => runOff(form.elements[0].value);
  F.manualCode = form => { const c = String(form.elements.code.value || '').replace(/\D/g, ''); if (/^\d{8,14}$/.test(c)) { stopScan(); lookupBarcode(c); } else form.elements.code.focus(); };
  F.saveQuick = async () => {
    const q = UI.qk, v = valsOf(q), err = document.getElementById('qk-err'), type = UI.add.type;
    if (!(v.k > 0)) { if (err) err.textContent = t('needKcal'); const el = document.getElementById('qk-p'); if (el) el.focus(); return; }
    const name = q.name.trim();
    const photo = await storePhoto(q);
    const per = r4(v);
    if (q.entry) {
      const e = dayGet(UI.date).log.find(x => x.id === q.entry.id);
      if (e) { e.name = name; e.per = per; e.type = UI.add.type; e.photo = photo; }
      save(); gcPhotos(); closeAll(); render(); toast(t('saved')); return;
    }
    const d = dayGet(UI.date, true);
    let kind = 'quick', ref = null;
    if (q.save && name) {
      const m = { id: 'm_' + uid(), name, photo, type, mode: 'manual', items: [], manual: per, servings: 1, used: 1, last: Date.now() };
      S.meals.push(m); kind = 'meal'; ref = m.id;
    }
    d.log.push({ id: uid(), t: nowFor(UI.date), type, kind, ref, name, photo, qty: 1, unit: null, per });
    save(); closeAll(); UI.tab = 'home'; render();
    toast(t(q.save && name ? 'addedSaved' : 'added', { meal: t('type_' + type) }));
  };
  F.saveMeal = async () => {
    const me = UI.me, err = document.getElementById('me-err'), name = me.name.trim();
    if (!name) { err.textContent = t('nameRequired'); document.getElementById('me-name').focus(); return; }
    if (me.mode === 'items' && !me.items.length) { err.textContent = t('needItems'); return; }
    const tot = meTotals();
    if (!(tot.k > 0)) { err.textContent = t('needKcal'); return; }
    const photo = await storePhoto(me);
    const old = me.id ? mealById(me.id) : null;
    const meal = {
      id: me.id || 'm_' + uid(), name, photo, type: me.type || null, mode: me.mode,
      items: me.mode === 'items' ? me.items.map(it => { const f = foodById(it.fid); return { fid: it.fid, amt: num(it.amt) || 0, snap: f ? { name: f.name, unit: f.unit, per: perUnit(f) } : it.snap }; }) : [],
      manual: me.mode === 'manual' ? r4(tot) : null,
      servings: num(me.servings) > 0 ? num(me.servings) : 1, used: old ? old.used || 0 : 0, last: old ? old.last || 0 : Date.now(),
    };
    if (old) Object.assign(old, meal); else S.meals.push(meal);
    save(); gcPhotos();
    const thenLog = me.thenLog;
    closeSheet();
    if (thenLog) openLog({ kind: 'meal', ref: meal.id, name: meal.name, photo: meal.photo, per: mealPer(meal), qty: 1, unit: null, type: UI.add.type });
    else { afterLibraryChange(); toast(t('saved')); }
  };
  F.saveFood = () => {
    const fe = UI.fe, err = document.getElementById('fe-err'), name = fe.name.trim(), amt = num(fe.amt), v = valsOf(fe);
    if (!name) { err.textContent = t('nameRequired'); document.getElementById('fe-name').focus(); return; }
    if (!(amt > 0)) { err.textContent = t('needAmount'); document.getElementById('fe-amt').focus(); return; }
    if (!(v.k > 0) && !(num(fe.k) === 0)) { err.textContent = t('needKcal'); return; }
    const food = Object.assign({ id: fe.id || 'f_' + uid(), name, amt, unit: fe.unit }, r4(v), fe.code ? { code: fe.code } : {});
    const i = S.foods.findIndex(x => x.id === food.id);
    if (i >= 0) S.foods[i] = Object.assign({}, S.foods[i], food); else S.foods.push(food);
    save();
    const then = fe.then;
    closeSheet();
    if (then === 'pick') { if (topSheet('add') && UI.add.mode === 'pick') closeSheet(); addItemToMeal(food); return; }
    if (then === 'log') { refreshAdd(); openLog({ kind: 'food', ref: food.id, name: food.name, photo: null, per: perUnit(food), qty: food.amt, unit: food.unit, type: UI.add.type }); return; }
    if (then === 'ai' && UI.ai) { toast(t('saved')); runAI(); return; }
    afterLibraryChange(); toast(t('saved'));
  };

  /* ================= Events ================= */
  document.addEventListener('click', e => {
    const di = e.target.closest('#date-input');
    if (di) { try { di.showPicker(); } catch (er) { /* phones open the picker themselves */ } return; }
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = A[el.dataset.act];
    if (!fn) return;
    if (el.tagName !== 'INPUT') e.preventDefault();
    fn(el, e);
  });
  document.addEventListener('input', e => { const el = e.target.closest('[data-in]'); if (el && I[el.dataset.in]) I[el.dataset.in](el, e); });
  document.addEventListener('change', e => { const el = e.target.closest('[data-ch]'); if (el && C[el.dataset.ch]) C[el.dataset.ch](el, e); });
  document.addEventListener('submit', e => { const f = e.target.closest('form[data-submit]'); if (!f) return; e.preventDefault(); if (F[f.dataset.submit]) F[f.dataset.submit](f, e); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && sheets.length) { e.preventDefault(); closeSheet(); return; }
    if (e.key === 'Enter' && e.target.id === 'lg-qty') { e.preventDefault(); saveLog(); return; }
    if (e.key === 'Enter' && e.target.id === 'ai-text' && !e.shiftKey) { e.preventDefault(); if (!UI.ai.busy) runAI(); }
    // In a weights session, Enter moves weight → reps → the next set's weight.
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.in === 'gymSet') {
      e.preventDefault();
      const all = [...e.target.closest('.sheet').querySelectorAll('[data-in=gymSet]')], nx = all[all.indexOf(e.target) + 1];
      if (nx) nx.focus(); else e.target.blur();
      return;
    }
    if (e.key === 'Enter' && e.target.id === 'gx-name') { e.preventDefault(); A.gymAddEx(); }
  });
  window.addEventListener('pagehide', flushSave);
  document.addEventListener('pointerover', e => {
    const c = e.target.closest && e.target.closest('.col');
    if (!c || e.pointerType === 'touch') return;
    const ch = CHARTS[c.dataset.c], r = document.getElementById('ro-' + c.dataset.c);
    if (ch && r) r.innerHTML = readoutHTML(ch.pts[+c.dataset.i], ch.fmtV);
  });
  document.addEventListener('focusout', e => {
    const el = e.target;
    if (el.dataset && el.dataset.in === 'goal') el.value = fmtIn(el.dataset.k === 'k' ? (S.settings.autoKcal ? goals().k : S.goals.k) : S.goals[el.dataset.k]);
  });
  window.addEventListener('afterprint', () => { const el = document.getElementById('print'); if (el) el.innerHTML = ''; });

  let lineObs = null;
  function afterRender() {
    if (needAuth()) { authBack(); mountGoogle(); }
    if (lineObs) { lineObs.disconnect(); lineObs = null; }
    const lines = Object.keys(CHARTS).filter(id => CHARTS[id].line && document.getElementById(id));
    if (!lines.length) return;
    if (window.ResizeObserver) { lineObs = new ResizeObserver(() => lines.forEach(drawLine)); lines.forEach(id => lineObs.observe(document.getElementById(id))); }
    else lines.forEach(drawLine);
  }

  let lastToday = todayKey();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { flushSave(); if (CL.state === 'on') { clearTimeout(CL.timer); cloudFlush(); } return; }
    if (CL.state === 'on' && CL.merged && Date.now() - CL.readAt > 60000 && !CL.busy) cloudSync(); // another device may have logged meanwhile
    if (CL.state === 'fail') cloudAgain();
    const now = todayKey();
    if (now !== lastToday) { if (UI.date === lastToday) UI.date = now; lastToday = now; if (!sheets.length) render(); }
    scheduleRemind();
  });
  window.addEventListener('online', () => { if (!ACC.busy) { if (needAuth()) serverStart(); else sayBye(); } if (CL.state === 'fail') { CL.tries = 0; cloudAgain(); } });
  // Another tab saved: take its changes in now, so the two rarely differ.
  window.addEventListener('storage', e => { if (e.key === STORE_KEY && e.newValue && e.newValue !== disk.raw) syncLater(); });
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (!needAuth() && (!S.onboarded || UI.tab === 'settings' || UI.tab === 'home') && !sheets.length) render(); });
  window.addEventListener('appinstalled', () => { installEvt = null; if (!sheets.length) render(); });
  if (!SINGLE && 'serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* offline mode unavailable */ }); });
  }

  // A small handle for debugging and for tests.
  window.Qoot = { version: VERSION, get state() { return S; }, get cloud() { return { state: CL.state, why: CL.why, dirty: pendingDocs() }; }, goals, weekStart, stats: days => stats(days), periodDays, parse: text => splitItems(text).map(parseItem).map(p => ({ p, r: resolveLocal(p) })) };

  // Before anything can be changed: note what an update from 2.7.0 left waiting.
  if (SERVER && ACC.user && !CL.rec && real()) { let owner = null; try { owner = localStorage.getItem(OWNER_KEY); } catch (e) { /* storage blocked */ } if (owner === ACC.user.id) { CL.rec = recLoad(owner); disk.write(); } }
  render();
  loadPhotos();
  cloudStart();
  scheduleRemind();
  // Tapping the reminder notification opens the review (the only time it opens by itself).
  const openFromNote = () => { if (S.onboarded && !needAuth() && !topSheet('eod')) { closeAll(); UI.tab = 'home'; render(); openEod(todayKey()); } };
  if (/[?&]eod=1/.test(location.search)) { history.replaceState(null, '', location.pathname); setTimeout(openFromNote, 0); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', ev => { if (ev.data && ev.data.type === 'eod') openFromNote(); });
  if (!PREVIEW && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { /* the browser decides */ });
})();
