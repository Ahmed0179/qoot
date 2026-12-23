// Stands in for a D1 binding, on node:sqlite (D1 is SQLite too). Only what src/worker.js uses.
// Each call waits a random moment first, so requests at once interleave as they would over a network;
// a batch then runs as one transaction, as D1 does.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function open(file, dir) {
  const db = new DatabaseSync(file); db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON');
  db.exec('CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)'); // the table wrangler keeps
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.sql')).sort()) {
    if (db.prepare('SELECT 1 FROM d1_migrations WHERE name = ?').get(f)) continue;
    db.exec('BEGIN'); db.exec(fs.readFileSync(path.join(dir, f), 'utf8')); db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(f); db.exec('COMMIT');
  }
  return db;
}
export function d1(db, { delay = 4, stats = {} } = {}) {
  const wait = () => new Promise(r => setTimeout(r, Math.random() * delay));
  const go = s => {
    const t = performance.now(), st = db.prepare(s.sql), before = db.prepare('SELECT total_changes() n').get().n;
    if (s.v.some(x => x === undefined)) throw new Error('D1_TYPE_ERROR: undefined'); // as D1 does
    const results = st.all(...s.v).map(x => ({ ...x })), changes = db.prepare('SELECT total_changes() n').get().n - before;
    stats.ms = (stats.ms || 0) + performance.now() - t; stats.queries = (stats.queries || 0) + 1; stats.returned = (stats.returned || 0) + results.length; stats.changed = (stats.changed || 0) + changes;
    return { success: true, results, meta: { changes } };
  };
  const stmt = (sql, v = []) => ({
    sql, v, bind: (...x) => stmt(sql, x),
    async run() { await wait(); stats.trips = (stats.trips || 0) + 1; return go(this); }, async all() { return this.run(); },
    async first(col) { const r = (await this.run()).results[0]; return r === undefined ? null : col ? r[col] : r; },
  });
  return {
    prepare: sql => stmt(sql),
    async batch(list) { await wait(); stats.trips = (stats.trips || 0) + 1; db.exec('BEGIN IMMEDIATE'); try { const r = list.map(go); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}
