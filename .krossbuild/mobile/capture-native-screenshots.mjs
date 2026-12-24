// Store screenshots of the native app's own screens. The same React Native
// screens are drawn in a browser at each store's exact phone size; nothing is
// framed, captioned or invented. A failure here never stops the release.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const platform = process.env.KROSS_PLATFORM;
const repo = process.cwd();
const app = path.join(repo, 'mobile');
const tools = path.join(repo, '.krossbuild/mobile');
const out = path.join(tools, 'native-web');
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1' } });

// Screens that open without an ID: tabs first, then the rest. Up to five.
const screens = [];
const walk = (directory, route) => {
  for (const name of fs.readdirSync(directory).sort()) {
    const file = path.join(directory, name);
    if (fs.statSync(file).isDirectory()) { if (!name.includes('[')) walk(file, /^\(.+\)$/.test(name) ? route : route + '/' + name); continue; }
    const match = /^([^_+\[][^\[]*)\.[jt]sx$/.exec(name);
    if (match) screens.push({ route: (match[1] === 'index' ? route : route + '/' + match[1]) || '/', tab: directory.includes('(tabs)'), home: match[1] === 'index' && route === '' });
  }
};
walk(path.join(app, 'app'), '');
const routes = [...new Set(screens.sort((a, b) => Number(b.home) - Number(a.home) || Number(b.tab) - Number(a.tab) || a.route.localeCompare(b.route)).map((screen) => screen.route))].slice(0, 5);
if (!routes.length) { console.log('No screens to capture.'); process.exit(0); }

// Draw the screens for a browser, leaving the app's own files as they were.
const kept = ['package.json', 'app.json'].map((name) => [path.join(app, name), fs.readFileSync(path.join(app, name), 'utf8')]);
try {
  const config = JSON.parse(kept[1][1]);
  config.expo.web = { ...(config.expo.web || {}), bundler: 'metro', output: 'single' };
  fs.writeFileSync(kept[1][0], JSON.stringify(config, null, 2));
  run('npx', ['expo', 'install', 'react-native-web', 'react-dom', '@expo/metro-runtime'], app);
  fs.rmSync(out, { recursive: true, force: true });
  run('npx', ['expo', 'export', '--platform', 'web', '--output-dir', out], app);
} finally {
  for (const [file, content] of kept) fs.writeFileSync(file, content);
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };
const server = http.createServer((request, response) => {
  const wanted = path.join(out, decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
  const file = wanted.startsWith(out) && fs.existsSync(wanted) && fs.statSync(wanted).isFile() ? wanted : path.join(out, 'index.html');
  response.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(response);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;

// Exact store sizes: the page is laid out at phone width and saved at three pixels per point.
// The App Store asks for iPad screenshots whenever the app can be installed on an iPad.
const tablet = !!JSON.parse(kept[1][1]).expo?.ios?.supportsTablet;
const sizes = platform === 'ios'
  ? [{ width: 430, height: 932, label: 'iphone-6.7' }, { width: 414, height: 896, label: 'iphone-6.5' }, ...(tablet ? [{ width: 1032, height: 1376, scale: 2, label: 'ipad-13' }] : [])]
  : [{ width: 360, height: 640, label: 'phone' }];
const folder = platform === 'ios' ? path.join(tools, 'fastlane/screenshots/en-US') : path.join(tools, 'fastlane/metadata/android/en-US/images/phoneScreenshots');
fs.rmSync(folder, { recursive: true, force: true });
fs.mkdirSync(folder, { recursive: true });
const { chromium } = createRequire(path.join(tools, 'shots', 'package.json'))('playwright');
const browser = await chromium.launch({ headless: true, ...(process.env.KROSS_CHROMIUM ? { executablePath: process.env.KROSS_CHROMIUM } : {}) });
let saved = 0;
try {
  for (const size of sizes) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale || 3, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const faults = [];
    page.on('pageerror', (error) => faults.push(String(error)));
    for (const [index, route] of routes.entries()) {
      faults.length = 0;
      await page.goto(origin + route, { waitUntil: 'load', timeout: 45000 });
      // A screen counts once it has drawn readable text and stopped changing.
      await page.waitForFunction(() => document.body.innerText.trim().length > 0, null, { timeout: 30000 });
      let previous = '';
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const now = await page.evaluate(() => document.body.innerText);
        if (now === previous) break;
        previous = now;
        await page.waitForTimeout(300);
      }
      if (faults.length || /Unmatched Route|This screen doesn't exist/i.test(previous)) { console.log('Skipped ' + route + ': it did not open cleanly.'); continue; }
      await page.screenshot({ path: path.join(folder, String(index + 1).padStart(2, '0') + '-' + size.label + '.png') });
      saved += 1;
    }
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(JSON.stringify({ screenshots: saved, routes }));
