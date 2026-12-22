#!/usr/bin/env node
// Builds dist/qoot.html: the whole app in one self-contained file
// (fonts, styles, scripts and icon inlined). Handy for sharing or opening offline.
//
//   node scripts/build-single.mjs            -> dist/qoot.html
//   node scripts/build-single.mjs --preview  -> dist/qoot-preview.html (sample data; printing,
//                                               downloads and install hidden for sandboxed hosts)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(join(root, p), 'utf8');
const preview = process.argv.includes('--preview');

const css = read('css/styles.css').replace(/url\(\.\.\/fonts\/([^)]+)\)/g, (_, file) =>
  `url(data:font/woff2;base64,${readFileSync(join(root, 'fonts', file)).toString('base64')})`);

let html = read('index.html');
// Links may carry a cache-busting "?v=…" (see index.html); the files themselves have no query.
html = html.replace(/<link rel="stylesheet" href="css\/styles\.css(?:\?[^"]*)?">/, () => `<style>\n${css}</style>`);
html = html.replace(/\s*<link rel="(?:manifest|apple-touch-icon|preload)"[^>]*>/g, '');
html = html.replace(/<link rel="icon"[^>]*>/, () =>
  `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(read('icons/icon.svg').trim())}">`);
html = html.replace(/<script src="js\/([^"?]+)(?:\?[^"]*)?"><\/script>/g, (_, file) =>
  `<script>\n${read('js/' + file).replace(/<\/script/gi, '<\\/script')}</script>`);
const flags = `<script>window.QOOT_SINGLE = true;${preview ? ' window.QOOT_PREVIEW = true;' : ''}</script>\n`;
html = html.replace('<script>\n', () => flags + '<script>\n');

mkdirSync(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist', preview ? 'qoot-preview.html' : 'qoot.html');
writeFileSync(out, html);
console.log(`Wrote ${out} (${Math.round(html.length / 1024)} KB)`);
