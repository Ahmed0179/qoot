// Puts the public files, and nothing else, in dist/public, with the security headers as Cloudflare's _headers file.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), OUT = path.join(ROOT, 'dist/public');
const FILES = `index.html privacy.html sw.js manifest.webmanifest LICENSE css/styles.css js/app.js js/brand.js js/i18n.js js/sync.js
icons/apple-touch-icon.png icons/icon-192.png icons/icon-512.png icons/icon-maskable-512.png icons/icon.svg icons/logo-light.svg icons/logo.svg icons/share.png
fonts/handjet-arabic-wght-normal.woff2 fonts/handjet-latin-wght-normal.woff2 fonts/readex-pro-arabic-wght-normal.woff2 fonts/readex-pro-latin-wght-normal.woff2
fonts/OFL-Handjet.txt fonts/OFL-Readex-Pro.txt`.split(/\s+/);

const read = f => fs.readFileSync(path.join(ROOT, f)), text = f => read(f).toString('utf8');
const version = JSON.parse(text('package.json')).version;
for (const f of ['index.html', 'sw.js', 'js/app.js']) if (!text(f).includes(version)) throw new Error(`${f} does not say ${version}`);
// Inline scripts run only by their hash. connect-src allows any https address because people choose their own AI provider.
const inline = [...text('index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${crypto.createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`);
const csp = ["default-src 'self'", ["script-src 'self' 'wasm-unsafe-eval'", ...inline, 'https://accounts.google.com/gsi/client', 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.5/+esm'].join(' '),
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style", "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self'",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*", 'frame-src https://accounts.google.com/gsi/', "worker-src 'self'", "manifest-src 'self'",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'"].join('; ');
fs.mkdirSync(OUT, { recursive: true });
// A file that is already right is left alone, so tests running at once can each build.
const put = (f, data) => { const to = path.join(OUT, f); if (fs.existsSync(to) && fs.readFileSync(to).equals(data)) return; fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, data); };
const want = new Set([...FILES, '_headers']);
for (const f of fs.readdirSync(OUT, { recursive: true, withFileTypes: true })) { const p = path.join(f.parentPath, f.name); if (f.isFile() && !want.has(path.relative(OUT, p).replaceAll('\\', '/'))) fs.unlinkSync(p); } // left from an earlier build
for (const f of FILES) put(f, read(f));
put('_headers', Buffer.from(`/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Permissions-Policy: camera=(self), microphone=(), geolocation=()
  Cross-Origin-Opener-Policy: same-origin-allow-popups
  Strict-Transport-Security: max-age=15552000
`));
console.log(`Qoot ${version}: ${FILES.length + 1} files in dist/public`);
