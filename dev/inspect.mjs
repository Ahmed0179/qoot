// What the local database holds, without personal data: node dev/inspect.mjs [file] ["SELECT ..."]
import { DatabaseSync } from 'node:sqlite';
const [file = '.local/qoot.db', sql] = process.argv.slice(2), db = new DatabaseSync(file, { readOnly: true });
if (sql) console.table(db.prepare(sql).all());
else {
  console.table(['users', 'sessions', 'docs', 'hits'].map(t => ({ table: t, rows: db.prepare(`SELECT count(*) n FROM ${t}`).get().n })));
  console.table(db.prepare('SELECT user_id, id, r, size, data IS NULL deleted FROM docs ORDER BY user_id, id LIMIT 50').all());
}
