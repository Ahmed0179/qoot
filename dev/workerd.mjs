// The same tests on Cloudflare's own runtime (workerd) and local D1, both of which come with wrangler:
// QOOT_ENGINE=workerd node tests/api.mjs. It runs the bundle wrangler would upload. Firebase stays a stand-in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let mf, options, made, fresh;
export const workerd = {
  // Resolves to the file where D1 keeps this database.
  async prepare(file) {
    const { Miniflare, convertV4MiniflareOptions } = await import('miniflare'), conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'qoot-workerd-')); made = out;
    const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'), 'deploy', '--dry-run', '--outdir', out], { cwd: ROOT, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, encoding: 'utf8' });
    if (r.status) throw new Error(r.stdout + r.stderr);
    const at = file === ':memory:' ? path.join(out, 'd1') : file + '.d1';
    fresh = o => new Miniflare(convertV4MiniflareOptions(o)); // miniflare 5 still takes the shorter options of 4 this way
    options = { modules: true, script: fs.readFileSync(path.join(out, 'worker.js'), 'utf8'), compatibilityDate: conf.compatibility_date, compatibilityFlags: conf.compatibility_flags, d1Databases: { DB: 'qoot' }, resourcePersistencePath: at,
      ratelimits: Object.fromEntries(conf.ratelimits.map(x => [x.name, { namespace_id: x.namespace_id, simple: x.simple }])), handleStructuredLogs: ({ message }) => console.error(message) };
    mf = fresh(options); await (await mf.getD1Database('DB')).prepare('SELECT 1').run();
    return path.join(at, fs.readdirSync(at, { recursive: true }).find(f => f.endsWith('.sqlite') && !f.endsWith('metadata.sqlite')));
  },
  async start(env) {
    const bindings = Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === 'string')); options = { ...options, bindings }; await mf.dispose(); mf = fresh(options); await mf.ready;
    let m = mf; const o = options, dir = made;
    return {
      fetch: async r => m.dispatchFetch(r.url, { method: r.method, headers: Object.fromEntries(r.headers), body: r.body ? Buffer.from(await r.arrayBuffer()) : undefined, redirect: 'manual' }),
      scheduled: async () => (await m.getWorker()).scheduled({ cron: '17 3 * * *' }),
      restart: async forget => { await m.dispose(); if (forget) fs.rmSync(path.join(o.resourcePersistencePath, 'ratelimit'), { recursive: true, force: true, maxRetries: 5 }); m = fresh(o); await m.ready; }, // a new process, as after a deploy: only the database remains
      idle: () => new Promise(r => setTimeout(r, 700)), // no way to ask workerd whether waitUntil work is done
      close: async () => { await m.dispose(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); },
    };
  },
};
