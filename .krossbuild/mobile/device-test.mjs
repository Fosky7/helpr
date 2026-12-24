// Starts the freshly built app on a real Android emulator or iPhone simulator
// in the cloud, waits, and records whether it is still running, with one
// screenshot. A failure here is reported, never hidden, and never stops the
// installable test file from being delivered.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const config = JSON.parse(process.env.KROSS_CONFIG || '{}');
const platform = process.env.KROSS_PLATFORM;
const repo = process.env.GITHUB_WORKSPACE || process.cwd();
const tools = path.join(repo, '.krossbuild/mobile');
// The native app lives in mobile/; the website-inside-an-app kind is generated in its tool folder.
const appRoot = path.join(repo, process.env.KROSS_APP_ROOT || 'mobile');
const shot = path.join(tools, 'device-shot.png');
const resultFile = path.join(tools, 'device-test.json');
const appId = String(config.appId || '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Every command sent to the test phone has a time limit: a frozen phone must end the check, never hold the build open.
let stage = 'before the app was installed';
const stuck = (error) => error && error.code === 'ETIMEDOUT';
const stuckError = () => new Error('The test phone stopped responding ' + stage + ', so the start could not be confirmed. Your installable file is not affected: try it on your own phone.');
// Asks the test phone without giving up on it: null means it did not answer in time.
const quiet = (command, args, options = {}) => {
  const out = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024, timeout: 30000, killSignal: 'SIGKILL', ...options });
  if (stuck(out.error)) { console.log('No answer from the test phone: ' + command + ' ' + args.join(' ')); return null; }
  return out;
};
const sh = (command, args, options = {}) => {
  const out = quiet(command, args, options);
  if (!out) throw stuckError();
  return out;
};
const must = (command, args, ms, options = {}) => {
  try { return execFileSync(command, args, { stdio: 'inherit', timeout: ms, killSignal: 'SIGKILL', ...options }); }
  catch (error) { if (stuck(error)) throw stuckError(); throw error; }
};
const result = { platform, device: '', launched: false, detail: '', screenshot: false, screens: [] };
// Fast mode deliberately does not navigate screens, match text or sign in.

try {
  if (!/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*){2,}$/.test(appId)) throw new Error('The app ID is missing.');
  if (platform === 'android') {
    const apk = path.join(appRoot, 'android/app/build/outputs/apk/release/app-release.apk');
    if (!fs.existsSync(apk)) throw new Error('The Android test file was not built.');
    result.device = 'Android emulator (' + (sh('adb', ['shell', 'getprop', 'ro.build.version.release']).stdout || '').trim() + ')';
    stage = 'while the app was being installed';
    must('adb', ['install', '-r', apk], 240000);
    sh('adb', ['logcat', '-c']);
    stage = 'while the app was being opened';
    must('adb', ['shell', 'monkey', '-p', appId, '-c', 'android.intent.category.LAUNCHER', '1'], 60000);
    stage = 'after the app was opened';
    // A slow test phone is not a broken app: only a clear "not running" answer counts against the app.
    const alive = () => { const out = quiet('adb', ['shell', 'pidof', appId]); return out ? (out.stdout || '').trim().length > 0 : null; };
    const fatal = (tags, size) => { const out = quiet('adb', ['logcat', '-d', '-s', ...tags]); return out ? new RegExp('FATAL EXCEPTION[\\s\\S]{0,' + size + '}').exec(out.stdout || '') : null; };
    let started = false, answered = false, silent = 0;
    for (let attempt = 0; attempt < 30 && !started && silent < 3; attempt += 1) {
      await sleep(2000);
      const state = alive();
      if (state === null) silent += 1; else { answered = true; silent = 0; started = state; }
    }
    if (!started) {
      if (!answered || silent >= 3) throw stuckError();
      // Say why when Android recorded it, so a failed start names its own cause.
      const why = fatal(['AndroidRuntime:E'], 700);
      throw new Error('The app did not start within a minute.' + (why ? ' Android reported: ' + why[0].replace(/\s+/g, ' ').slice(0, 600) : ''));
    }
    // Still running while its first screens draw: checked every 3 seconds for 15 seconds.
    let openFor = 0, slow = false;
    for (let step = 1; step <= 5; step += 1) {
      await sleep(3000);
      const state = alive();
      if (state === false) {
        const crash = fatal(['AndroidRuntime:E', 'ReactNativeJS:E'], 600);
        throw new Error('The app closed itself after starting.' + (crash ? ' ' + crash[0].replace(/\s+/g, ' ').slice(0, 500) : ''));
      }
      if (state === null) slow = true; else openFor = step * 3;
    }
    const log = quiet('adb', ['logcat', '-d', '-s', 'AndroidRuntime:E', 'ReactNativeJS:E']);
    const crash = log ? /FATAL EXCEPTION[\s\S]{0,600}/.exec(log.stdout || '') : null;
    if (crash) throw new Error('The app reported a fatal launch error: ' + crash[0].replace(/\s+/g, ' ').slice(0, 500));
    if (!log) slow = true;
    // Seen open for under 9 seconds is not enough to call it started.
    if (openFor < 9) throw stuckError();
    const capture = quiet('adb', ['exec-out', 'screencap', '-p'], { encoding: 'buffer' });
    if (capture && capture.stdout && capture.stdout.length > 1000) { fs.writeFileSync(shot, capture.stdout); result.screenshot = true; }
    else if (!capture) {
      slow = true;
      // The emulator can photograph its own screen when the phone inside it is too busy to.
      const folder = path.join(tools, 'device-shots');
      fs.mkdirSync(folder, { recursive: true });
      const taken = quiet('adb', ['emu', 'screenrecord', 'screenshot', folder]);
      const file = taken ? fs.readdirSync(folder).find((name) => name.endsWith('.png')) : null;
      if (file && fs.statSync(path.join(folder, file)).size > 1000) { fs.copyFileSync(path.join(folder, file), shot); result.screenshot = true; }
    }
    result.launched = true;
    result.detail = slow
      ? 'It started and was still open after ' + openFor + ' seconds. The test phone then became too slow to finish every check' + (result.screenshot ? '' : ', so no screenshot was taken') + '. Screens and sign-in are yours to check.'
      : 'It started and stayed open for 15 seconds. Screens and sign-in are yours to check.';
  } else if (platform === 'ios') {
    const products = path.join(appRoot, 'ios/build/Build/Products/Release-iphonesimulator');
    const app = fs.existsSync(products) ? fs.readdirSync(products).find((name) => name.endsWith('.app')) : null;
    if (!app) throw new Error('The iPhone simulator build was not produced.');
    // A zipped copy of the simulator app, for the clickable cloud phone. Made first so a failed start below does not lose it.
    try { execFileSync('ditto', ['-c', '-k', '--keepParent', path.join(products, app), path.join(tools, 'simulator-app.zip')], { timeout: 180000, killSignal: 'SIGKILL' }); } catch { /* the start test does not need it */ }
    const listed = JSON.parse(must('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], 60000, { encoding: 'utf8', stdio: 'pipe' }));
    const phones = Object.entries(listed.devices).filter(([runtime]) => /iOS/.test(runtime)).sort(([a], [b]) => b.localeCompare(a, undefined, { numeric: true }))
      .flatMap(([, devices]) => devices).filter((device) => /^iPhone/.test(device.name));
    const phone = phones.find((device) => !/SE|mini/i.test(device.name)) || phones[0];
    if (!phone) throw new Error('The cloud machine has no iPhone simulator.');
    result.device = phone.name + ' simulator';
    sh('xcrun', ['simctl', 'boot', phone.udid], { timeout: 120000 });
    must('xcrun', ['simctl', 'bootstatus', phone.udid, '-b'], 300000);
    stage = 'while the app was being installed';
    must('xcrun', ['simctl', 'install', phone.udid, path.join(products, app)], 240000);
    stage = 'while the app was being opened';
    const launch = sh('xcrun', ['simctl', 'launch', phone.udid, appId]);
    if (launch.status !== 0) throw new Error('The app did not start: ' + String(launch.stderr || launch.stdout).trim().slice(0, 400));
    stage = 'after the app was opened';
    await sleep(20000);
    // A slow simulator is not a broken app: ask up to three times, and only a clear "not running" counts against the app.
    let alive = null;
    for (let attempt = 0; attempt < 3 && alive === null; attempt += 1) {
      const listed = quiet('xcrun', ['simctl', 'spawn', phone.udid, 'launchctl', 'list']);
      if (listed) alive = (listed.stdout || '').includes(appId);
    }
    if (alive === null) throw stuckError();
    if (!alive) throw new Error('The app closed itself after starting.');
    const capture = quiet('xcrun', ['simctl', 'io', phone.udid, 'screenshot', shot]);
    if (capture && capture.status === 0 && fs.existsSync(shot)) result.screenshot = true;
    result.launched = true;
    result.detail = capture
      ? 'It started and stayed open for 20 seconds. Screens and sign-in are yours to check.'
      : 'It started and stayed open for 20 seconds. The test phone then became too slow to take a screenshot. Screens and sign-in are yours to check.';
  } else throw new Error('Unsupported platform');
} catch (error) {
  result.launched = false;
  result.detail = String(error && error.message ? error.message : error).slice(0, 900);
}
fs.writeFileSync(resultFile, JSON.stringify(result));
console.log(JSON.stringify(result));
// Leave at once: nothing left running may keep the cloud machine waiting.
process.exit(0);
