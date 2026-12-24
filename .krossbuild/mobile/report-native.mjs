import fs from 'node:fs';
import crypto from 'node:crypto';
const phase = process.argv[2];
const config = JSON.parse(process.env.KROSS_CONFIG || '{}');
const platform = process.env.KROSS_PLATFORM;
const headers = { 'content-type': 'application/json', 'x-kross-mobile-token': process.env.KROSS_CALLBACK_TOKEN || '' };
async function post(body) {
  const response = await fetch(process.env.KROSS_CALLBACK_URL, { method: 'POST', headers, body: JSON.stringify({ ...body, buildId: config[platform + 'BuildId'], runId: process.env.GITHUB_RUN_ID, runUrl: process.env.GITHUB_SERVER_URL + '/' + process.env.GITHUB_REPOSITORY + '/actions/runs/' + process.env.GITHUB_RUN_ID }) });
  if (!response.ok) throw new Error('Build callback failed: ' + response.status + ' ' + (await response.text()).slice(0, 500));
}
if (phase === 'android-key') {
  await post({ phase, keystoreBase64: fs.readFileSync('.krossbuild/mobile/upload.jks').toString('base64') });
} else if (phase === 'test-file') {
  // The installable Android test file, signed with the app's own upload key.
  const bytes = fs.readFileSync('mobile/android/app/build/outputs/apk/release/app-release.apk');
  const response = await fetch(process.env.KROSS_UPLOAD_URL, { method: 'PUT', headers: { 'content-type': 'application/vnd.android.package-archive', 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error('Test file upload failed: ' + response.status + ' ' + (await response.text()).slice(0, 500));
  await post({ phase: 'artifact', size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
} else if (phase === 'test-done') {
  // What the emulator or simulator showed. A missing result means it never ran, and is said so.
  let test = { launched: false, device: '', detail: 'The emulator or simulator did not run, so the app was not started there.', screenshot: false };
  try { test = { ...test, ...JSON.parse(fs.readFileSync('.krossbuild/mobile/device-test.json', 'utf8')) }; } catch { /* keep the honest default */ }
  let shot;
  if (test.screenshot && process.env.KROSS_SHOT_URL && fs.existsSync('.krossbuild/mobile/device-shot.png')) {
    const bytes = fs.readFileSync('.krossbuild/mobile/device-shot.png');
    const response = await fetch(process.env.KROSS_SHOT_URL, { method: 'PUT', headers: { 'content-type': 'image/png', 'x-upsert': 'true' }, body: bytes });
    if (response.ok) shot = { size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
  }
  // Each screen the cloud phone opened, with its picture when one was taken.
  let urls = [];
  try { urls = JSON.parse(process.env.KROSS_SCREEN_URLS || '[]'); } catch { urls = []; }
  const screens = [];
  for (const [index, screen] of (Array.isArray(test.screens) ? test.screens : []).slice(0, 6).entries()) {
    const entry = { route: String(screen.route || '').slice(0, 200), changed: !!screen.changed, opened: !!screen.opened, unverified: !!screen.unverified, detail: String(screen.detail || '').slice(0, 400) };
    const file = '.krossbuild/mobile/screen-shot-' + index + '.png';
    if (screen.shot && urls[index] && fs.existsSync(file)) {
      const bytes = fs.readFileSync(file);
      const response = await fetch(urls[index], { method: 'PUT', headers: { 'content-type': 'image/png', 'x-upsert': 'true' }, body: bytes }).catch(() => null);
      if (response && response.ok) entry.shot = { index, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    }
    screens.push(entry);
  }
  // The iPhone simulator copy of the app, stored privately for the clickable cloud phone.
  let simApp;
  if (process.env.KROSS_SIM_URL && fs.existsSync('.krossbuild/mobile/simulator-app.zip')) {
    const bytes = fs.readFileSync('.krossbuild/mobile/simulator-app.zip');
    const response = await fetch(process.env.KROSS_SIM_URL, { method: 'PUT', headers: { 'content-type': 'application/zip', 'x-upsert': 'true' }, body: bytes }).catch(() => null);
    if (response && response.ok) simApp = { size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
  }
  await post({ phase: 'device-test', deviceTest: { launched: !!test.launched, device: String(test.device || '').slice(0, 120), detail: String(test.detail || '').slice(0, 900) }, ...(shot ? { shot } : {}), ...(simApp ? { simApp } : {}), ...(screens.length ? { screens } : {}) });
  await post({ phase: 'success', storeUploaded: false });
} else if (phase === 'success') {
  const artifact = platform === 'android' ? 'mobile/android/app/build/outputs/bundle/release/app-release.aab' : '.krossbuild/mobile/build/App.ipa';
  const bytes = fs.readFileSync(artifact);
  const response = await fetch(process.env.KROSS_UPLOAD_URL, { method: 'PUT', headers: { 'content-type': 'application/octet-stream', 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error('Release upload failed: ' + response.status + ' ' + (await response.text()).slice(0, 500));
  await post({ phase: 'artifact', size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  await post({ phase: 'success', storeUploaded: platform === 'ios' ? !!process.env.KROSS_APPLE_P8 : !!process.env.KROSS_GOOGLE_PLAY_JSON });
} else {
  await post({ phase: 'failure', error: 'The cloud runner failed. Open the run for the exact build or store response.' });
}
