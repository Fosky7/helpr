import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const escape = (value) => String(value).replace(/[&<>"']/g, (letter) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[letter]));
const colour = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
// The old runner wrote an unfiltered, solid RGB PNG. Recognise only that exact
// fallback, never replace an owner's genuine artwork based on its colour.
function oldBlue(file) {
  const png = fs.readFileSync(file);
  if (png.length < 33 || png.toString('ascii', 1, 4) !== 'PNG' || png.readUInt32BE(16) !== 1024 || png.readUInt32BE(20) !== 1024 || png[25] !== 2) return false;
  const chunks = [];
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset);
    if (offset + length + 12 > png.length) return false;
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') chunks.push(png.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  try {
    const raw = zlib.inflateSync(Buffer.concat(chunks), { maxOutputLength: 3146752 });
    if (raw.length !== 3146752) return false;
    for (let y = 0; y < 1024; y++) {
      const row = y * 3073;
      if (raw[row] !== 0) return false;
      for (let x = 0; x < 1024; x++) if (raw[row + 1 + x * 3] !== 31 || raw[row + 2 + x * 3] !== 94 || raw[row + 3 + x * 3] !== 255) return false;
    }
    return true;
  } catch { return false; }
}

export function prepareIcon({ repo, app, expo, manifest, label }) {
  const local = (name) => {
    if (typeof name !== 'string') return null;
    const file = path.resolve(app, name);
    if (!file.startsWith(app + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) return null;
    return file;
  };
  const configured = local(expo.icon);
  const own = configured && !oldBlue(configured) ? configured : local('./assets/icon.svg');
  const website = ['public/icon-1024.png', 'public/icon-512.png', 'public/android-chrome-512x512.png', 'public/icon.png', 'public/logo.png', 'public/apple-touch-icon.png', 'public/favicon.svg', 'public/logo.svg', 'public/favicon.png']
    .map((file) => path.join(repo, file)).find((file) => fs.existsSync(file) && !fs.lstatSync(file).isSymbolicLink() && fs.statSync(file).isFile());
  const source = own || website;
  const assets = path.join(app, 'assets');
  fs.mkdirSync(assets, { recursive: true });
  const svg = source && path.extname(source).toLowerCase() === '.svg' ? fs.readFileSync(source, 'utf8') : null;
  const background = colour(expo.android?.adaptiveIcon?.backgroundColor) || colour(expo.primaryColor) || colour(expo.backgroundColor) || colour(svg?.match(/#[0-9a-f]{6}\b/i)?.[0]) || '#334155';
  const sourceKind = own ? 'app' : website ? 'website' : 'monogram';
  let image = source;
  if (svg || !source) {
    image = path.join(assets, 'icon-source.svg');
    const initial = Array.from(label.trim())[0]?.toUpperCase() || 'A';
    fs.writeFileSync(image, svg || `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><title>${escape(label)} launcher icon</title><rect width="1024" height="1024" rx="180" fill="${background}"/><text x="512" y="690" text-anchor="middle" font-family="sans-serif" font-size="620" font-weight="700" fill="#ffffff">${escape(initial)}</text></svg>`);
  }
  const explicitAdaptive = local(expo.android?.adaptiveIcon?.foregroundImage);
  // Every generated PNG and adaptive image is rendered only after npm install;
  // this build-only dependency never enters the phone's JavaScript bundle.
  manifest.devDependencies = manifest.devDependencies || {};
  manifest.devDependencies['@resvg/resvg-js'] = '2.6.2';
  fs.writeFileSync(path.join(assets, 'icon-plan.json'), JSON.stringify({ source: path.relative(app, image), output: own && !svg ? null : 'assets/icon.png', adaptive: explicitAdaptive ? null : 'assets/adaptive-icon.png', background }));
  if (!own || svg) expo.icon = './assets/icon.png';
  expo.android.adaptiveIcon = { ...(expo.android.adaptiveIcon || {}), backgroundColor: background, ...(!explicitAdaptive ? { foregroundImage: './assets/adaptive-icon.png' } : {}) };
  return sourceKind;
}