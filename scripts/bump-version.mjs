import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 读取 / 更新 app.json、package.json、package-lock.json 的版本号。跨平台可用。 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const value = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
};

const noBump = has('--no-bump');
const dryRun = has('--dry-run');
const explicitVersion = value('--version');
const explicitCode = value('--code');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function bumpPatch(version) {
  const parts = version.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^\d+$/.test(part))) {
    throw new Error(`无法自动升版本，当前版本不是 x.y.z：${version}`);
  }
  return `${parts[0]}.${parts[1]}.${Number(parts[2]) + 1}`;
}

const appFile = path.join(root, 'app.json');
const packageFile = path.join(root, 'package.json');
const lockFile = path.join(root, 'package-lock.json');

const app = readJson(appFile);
const pkg = readJson(packageFile);
const lock = readJson(lockFile);

const currentVersion = app?.expo?.version;
const currentCode = app?.expo?.android?.versionCode;
if (!currentVersion) throw new Error('app.json 缺少 expo.version');
if (!Number.isInteger(currentCode) || currentCode < 1) throw new Error('app.json 缺少 expo.android.versionCode');

let version = currentVersion;
let code = currentCode;
let changed = false;

if (!noBump) {
  version = explicitVersion ?? bumpPatch(currentVersion);
  if (explicitVersion && !/^\d+\.\d+\.\d+$/.test(explicitVersion)) {
    throw new Error(`--version 必须是 x.y.z：${explicitVersion}`);
  }
  code = explicitCode ? Number(explicitCode) : currentCode + 1;
  if (!Number.isInteger(code) || code < 1) throw new Error(`--code 必须是正整数：${explicitCode}`);
  changed = version !== currentVersion || code !== currentCode;
}

if (!noBump && changed) {
  app.expo.version = version;
  app.expo.android = { ...app.expo.android, versionCode: code };
  app.expo.ios = { ...app.expo.ios, buildNumber: String(code) };
  pkg.version = version;
  lock.version = version;
  if (lock.packages?.['']) lock.packages[''].version = version;

  if (!dryRun) {
    writeJson(appFile, app);
    writeJson(packageFile, pkg);
    writeJson(lockFile, lock);
  }
}

console.log(JSON.stringify({ version, code, changed, dryRun }));
