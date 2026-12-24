// Replaces the checked-out code with the exact files of the project's last
// successful live deployment, so the phone app can never contain unpublished work.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const stop = (message) => { console.error(message); process.exit(1); };
const config = JSON.parse(process.env.KROSS_CONFIG || '{}');
const url = process.env.KROSS_SOURCE_URL;
if (!url) stop('The published website version was not handed to this build. Start the build again.');
const response = await fetch(url);
if (!response.ok) stop(`The published website version could not be downloaded (${response.status}). Start the build again.`);
const body = Buffer.from(await response.arrayBuffer());
if (createHash('sha256').update(body).digest('hex') !== config.sourceSha256) stop('The downloaded files are not the published website version. Nothing was built.');
// The package arrives compressed; older handoffs sent it as plain text.
const packed = body[0] === 0x1f && body[1] === 0x8b;
let files;
try { files = JSON.parse((packed ? gunzipSync(body) : body).toString('utf8')); }
catch { stop('The published website version could not be opened. Start the build again.'); }
if (!Array.isArray(files) || !files.length) stop('The published website version is empty. Deploy the website again, then rebuild.');

const root = process.cwd();
// Kept from the checkout: git's own folder, the workflow, and these build tools.
const keep = new Set(['.git', '.github', path.relative(root, import.meta.dirname).split(path.sep)[0]]);
for (const name of fs.readdirSync(root)) if (!keep.has(name)) fs.rmSync(path.join(root, name), { recursive: true, force: true });
let written = 0;
for (const file of files) {
  const relative = String(file?.path || '').replace(/\\/g, '/');
  const parts = relative.split('/');
  if (!relative || relative.startsWith('/') || parts.some((part) => part === '' || part === '..') || keep.has(parts[0])) continue;
  if (typeof file.content !== 'string') continue;
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, file.content);
  written += 1;
}
if (!written) stop('The published website version had no usable files. Deploy the website again, then rebuild.');
console.log(`Using the published website version: ${written} files.`);
