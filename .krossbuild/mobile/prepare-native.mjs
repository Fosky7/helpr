import fs from 'node:fs';
import path from 'node:path';
import { prepareIcon } from './native-icon.mjs';

const config = JSON.parse(process.env.KROSS_CONFIG || '{}');
const platform = process.env.KROSS_PLATFORM;
if (!['android', 'ios'].includes(platform)) throw new Error('Unsupported platform');
// --update: prepare the same app for an update to installed copies; nothing is signed or sent to a store.
const updateOnly = process.argv.includes('--update');
const repo = process.cwd();
const app = path.join(repo, 'mobile');
const tools = path.join(repo, '.krossbuild/mobile');
const read = (file) => fs.readFileSync(file, 'utf8');
if (!fs.existsSync(path.join(app, 'app.json')) || !fs.existsSync(path.join(app, 'package.json'))) {
  throw new Error('This project has no native app yet. Create it in the Mobile dialog first.');
}

// 1. Collect the native app's own source.
const sources = [];
const walk = (directory) => {
  for (const name of fs.readdirSync(directory)) {
    if (['node_modules', 'android', 'ios', '.expo', 'dist'].includes(name)) continue;
    const file = path.join(directory, name);
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error('Symbolic links cannot enter the phone app: ' + name);
    if (stat.isDirectory()) walk(file);
    else if (/\.(?:[cm]?[jt]sx?|json)$/.test(name)) sources.push({ file: path.relative(app, file).split(path.sep).join('/'), content: read(file) });
  }
};
walk(app);

// 2. One backend only: the website's. Anything else stops the build.
const backend = config.backend && config.backend.url && config.backend.key ? config.backend : null;
const sharedHost = backend ? new URL(backend.url).host : null;
const problems = [];
for (const source of sources) {
  if (source.file === 'package.json' || source.file === 'package-lock.json') continue;
  for (const match of source.content.matchAll(/\b([a-z0-9]{16,32}\.supabase\.(?:co|in))\b/g)) {
    if (match[1] !== sharedHost) problems.push(source.file + ' names another backend (' + match[1] + ')');
  }
  if (source.file !== 'lib/backend.ts' && /\bcreateClient\s*\(/.test(source.content) && /@supabase\/supabase-js/.test(source.content)) {
    problems.push(source.file + ' opens its own backend connection instead of using lib/backend.ts');
  }
}
if (problems.length) throw new Error('The phone app must use the website\'s backend only: ' + [...new Set(problems)].join('; '));
fs.writeFileSync(path.join(app, '.env'), backend
  ? 'EXPO_PUBLIC_BACKEND_URL=' + new URL(backend.url).origin + '\nEXPO_PUBLIC_BACKEND_KEY=' + backend.key + '\n'
  : 'EXPO_PUBLIC_BACKEND_URL=\nEXPO_PUBLIC_BACKEND_KEY=\n');

// 3. Phone features: keep a package and its permission only when a screen uses it.
const label = String(config.appName || 'This app');
const FEATURES = {
  camera: { module: 'camera', pkgs: ['expo-image-picker'] },
  location: { module: 'location', pkgs: ['expo-location'] },
  backgroundLocation: { module: 'backgroundLocation', pkgs: ['expo-task-manager'] },
  microphone: { module: 'microphone', pkgs: ['expo-audio'] },
  purchases: { module: 'purchases', pkgs: ['expo-iap'] },
  notifications: { module: '(?:notifications|pushRegistration)', pkgs: ['expo-notifications'] },
  biometrics: { module: 'biometrics', pkgs: ['expo-local-authentication'] },
  // Not a permission: tablets may turn sideways only when the app's layout asks for it.
  rotation: { module: 'rotation', pkgs: ['expo-screen-orientation'] },
};
// The app's root layout loads the background task, so it counts as a screen here.
const outsideDevice = sources.filter((source) => !source.file.startsWith('lib/device/') && /\.[cm]?[jt]sx?$/.test(source.file));
const used = {};
for (const [name, feature] of Object.entries(FEATURES)) {
  const helper = new RegExp('lib/device/' + feature.module + '[\'"]|\\./device/' + feature.module + '[\'"]');
  const direct = new RegExp('from\\s+[\'"](?:' + feature.pkgs.join('|') + ')[\'"]');
  used[name] = outsideDevice.some((source) => helper.test(source.content) || direct.test(source.content));
}
// Background location is location too: the phone asks for "while using" first.
const anyLocation = used.location || used.backgroundLocation;
const plugins = [];
if (used.camera) plugins.push(['expo-image-picker', { cameraPermission: label + ' uses the camera for photos you choose to take.', photosPermission: label + ' opens your photo library when you choose a photo.', microphonePermission: false }]);
if (anyLocation) plugins.push(['expo-location', used.backgroundLocation
  ? { locationWhenInUsePermission: label + ' uses your location for features you turn on.', locationAlwaysAndWhenInUsePermission: label + ' keeps using your location in the background for the feature you turned on, until you turn it off.', isIosBackgroundLocationEnabled: true, isAndroidBackgroundLocationEnabled: true, isAndroidForegroundServiceEnabled: true }
  : { locationWhenInUsePermission: label + ' uses your location for features you turn on.' }]);
if (used.microphone) plugins.push(['expo-audio', { microphonePermission: label + ' uses the microphone for recordings you choose to make.', recordAudioAndroid: true, enableBackgroundRecording: false, enableBackgroundPlayback: false }]);
if (used.purchases) plugins.push('expo-iap');
if (used.notifications) plugins.push('expo-notifications');
if (used.rotation) plugins.push('expo-screen-orientation');
if (used.biometrics) plugins.push(['expo-local-authentication', { faceIDPermission: label + ' uses Face ID to confirm it is you.' }]);
const manifest = JSON.parse(read(path.join(app, 'package.json')));
manifest.dependencies = manifest.dependencies || {};
for (const [name, feature] of Object.entries(FEATURES)) if (!used[name] && !(name === 'location' && anyLocation)) for (const pkg of feature.pkgs) delete manifest.dependencies[pkg];
if (!used.notifications) delete manifest.dependencies['expo-device'];
// Installed apps can take newer screens without a new store build; the runner picks the version that fits this Expo release.
if (config.manifestUrl) manifest.dependencies['expo-updates'] = manifest.dependencies['expo-updates'] || '*';

// 4. Identity, version and permissions come from the saved mobile settings.
const appJson = JSON.parse(read(path.join(app, 'app.json')));
const expo = appJson.expo = appJson.expo || {};
const featurePackages = new Set(Object.values(FEATURES).flatMap((feature) => feature.pkgs));
const pluginName = (plugin) => Array.isArray(plugin) ? plugin[0] : plugin;
expo.name = label;
expo.version = String(config.versionName || '1.0.0');
expo.ios = { ...(expo.ios || {}), bundleIdentifier: config.appId, buildNumber: String(config.buildNumber), infoPlist: { ...((expo.ios || {}).infoPlist || {}), ITSAppUsesNonExemptEncryption: false } };
// Phones are installed upright. An iPad may be held any way round when the app's layout turns rotation on; otherwise it stays upright too.
const upright = ['UIInterfaceOrientationPortrait'];
const anyWay = ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown', 'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'];
expo.orientation = 'portrait';
expo.ios.infoPlist.UISupportedInterfaceOrientations = upright;
expo.ios.infoPlist['UISupportedInterfaceOrientations~ipad'] = used.rotation ? anyWay : upright;
expo.ios.requireFullScreen = !used.rotation;
// Updates: installed apps ask this address for newer screens, quietly, and use them from the next start.
// Only apps built with the same device features, permissions and packages take them.
const runtime = config.nativeFingerprints && config.nativeFingerprints[platform];
if (config.manifestUrl && runtime) {
  expo.runtimeVersion = runtime;
  expo.updates = { url: config.manifestUrl, enabled: true, checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0, requestHeaders: { 'kross-installation-id': 'pending' } };
  // A private random ID, kept on this phone, places it in a stable gradual-delivery group.
  // Only the declared header changes; Expo's rollback protection stays enabled.
  const updateGroup = path.join(app, 'lib', 'device', 'updateGroup.ts');
  fs.writeFileSync(updateGroup, `import * as SecureStore from "expo-secure-store";\nimport { setUpdateRequestHeadersOverride } from "expo-updates";\n\nconst KEY = "kross-installation-id";\nasync function identifyInstallation() {\n  try {\n    let id = await SecureStore.getItemAsync(KEY);\n    if (!id || !/^[0-9a-f-]{36}$/.test(id)) {\n      id = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (letter) => {\n        const value = Math.floor(Math.random() * 16);\n        return (letter === "x" ? value : (value & 3) | 8).toString(16);\n      });\n      await SecureStore.setItemAsync(KEY, id);\n    }\n    setUpdateRequestHeadersOverride({ "kross-installation-id": id });\n  } catch { /* Full releases still work if private storage is unavailable. */ }\n}\nvoid identifyInstallation();\n`);
  const rootLayout = path.join(app, 'app', '_layout.tsx');
  const rootSource = read(rootLayout);
  if (!rootSource.includes('lib/device/updateGroup')) fs.writeFileSync(rootLayout, 'import "@/lib/device/updateGroup";\n' + rootSource);
}
// The camera helper takes photos only: sound is recorded only when a screen uses the microphone helper.
const blocked = new Set((expo.android || {}).blockedPermissions || []);
if (used.microphone) blocked.delete('android.permission.RECORD_AUDIO'); else blocked.add('android.permission.RECORD_AUDIO');
expo.android = { ...(expo.android || {}), package: config.appId, versionCode: Number(config.buildNumber), blockedPermissions: [...blocked] };
// Android gets backend notifications through Firebase: its file comes from the saved mobile settings.
const firebase = process.env.KROSS_GOOGLE_SERVICES || '';
if (platform === 'android' && used.notifications && firebase) {
  const parsed = JSON.parse(firebase);
  const ids = (parsed.client || []).map((client) => client?.client_info?.android_client_info?.package_name);
  if (!ids.includes(config.appId)) throw new Error('The saved Firebase file is for another app ID (' + ids.filter(Boolean).join(', ') + '), not ' + config.appId + '.');
  fs.writeFileSync(path.join(app, 'google-services.json'), JSON.stringify(parsed));
  expo.android.googleServicesFile = './google-services.json';
} else {
  delete expo.android.googleServicesFile;
}
expo.plugins = [
  ...(expo.plugins || []).filter((plugin) => !featurePackages.has(pluginName(plugin))),
  ...plugins,
];

// A generated app can name a config plugin without naming its package. Restore the
// standard splash-screen package, and leave local or explicitly installed plugins
// alone. An unavailable third-party plugin must not stop the entire phone build.
const AUTO_INSTALL_PLUGINS = { 'expo-splash-screen': '~58.0.15' };
const installedPackages = { ...(manifest.devDependencies || {}), ...manifest.dependencies };
const addedPackages = [];
const removedPlugins = [];
expo.plugins = expo.plugins.filter((plugin) => {
  const name = pluginName(plugin);
  if (typeof name !== 'string' || name.startsWith('.') || name.startsWith('/')) return true;
  const packageName = name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0];
  if (installedPackages[packageName]) return true;
  const version = AUTO_INSTALL_PLUGINS[packageName];
  if (version) {
    manifest.dependencies[packageName] = version;
    installedPackages[packageName] = version;
    addedPackages.push(packageName);
    return true;
  }
  removedPlugins.push(name);
  return false;
});
// Packages the app does not name itself arrive at whatever version is newest that day,
// and a newer one can need a later Expo release than this app has. Hold each to the
// version this Expo release was built with, so a library update cannot break the build.
const EXPO_MATCHED_VERSIONS = { 58: { 'react-native-worklets': '0.13.3', 'react-native-reanimated': '4.7.1' } };
const expoRelease = Number((String(manifest.dependencies.expo || '').match(/(\d+)\./) || [])[1]);
const heldPackages = [];
for (const [name, version] of Object.entries(EXPO_MATCHED_VERSIONS[expoRelease] || {})) {
  // A version the app names itself must agree with the held one, or the install is refused.
  for (const group of ['dependencies', 'devDependencies']) if (manifest[group] && manifest[group][name]) manifest[group][name] = version;
  manifest.overrides = { ...(manifest.overrides || {}), [name]: version };
  heldPackages.push(name);
}
// 5. Preserve a supplied icon, otherwise use the app's own brand artwork.
const icon = prepareIcon({ repo, app, expo, manifest, label });
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(app, 'app.json'), JSON.stringify(appJson, null, 2) + '\n');

// 6. Store listing text and the signing lane.
if (!updateOnly) {
  const metadata = config.metadata || {};
  const androidText = path.join(tools, 'fastlane/metadata/android/en-US');
  fs.mkdirSync(androidText, { recursive: true });
  for (const [name, value] of Object.entries({ 'title.txt': metadata.title, 'short_description.txt': metadata.subtitle, 'full_description.txt': metadata.description, 'whatsnew.txt': metadata.releaseNotes })) {
    fs.writeFileSync(path.join(androidText, name), String(value || '').slice(0, name === 'short_description.txt' ? 80 : 4000));
  }
  fs.copyFileSync(path.join(tools, 'Fastfile.native'), path.join(tools, 'fastlane/Fastfile'));
}
if (removedPlugins.length) console.warn('Skipped unavailable native plugins: ' + removedPlugins.join(', '));
console.log(JSON.stringify({ backend: sharedHost || 'none', features: used, icon, backendNotifications: !!expo.android.googleServicesFile, plugins: expo.plugins.map(pluginName), addedPackages, removedPlugins, heldPackages, updates: !!expo.updates }));
