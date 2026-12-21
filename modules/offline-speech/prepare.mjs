import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

process.chdir(dirname(fileURLToPath(import.meta.url)));
const platform = process.argv[2];
const check = process.argv.includes('--check');
const github = 'https://github.com/';
const sherpa = github + 'k2-fsa/sherpa-onnx/releases/download/';
const artifacts = {
  android: [
    [sherpa + 'v2.0.2/sherpa-onnx-2.0.2.aar', '6420cfb86c2ef8462dadd77b2202b7430487bdfb2bc715e9ce2864871209a80e'],
  ],
  ios: [
    [sherpa + 'xcframework/sherpa-onnx-v2.0.2-ios-static.xcframework.zip', '2f02c8255ae152da859753a7ec9570d140bbab01c38f3f8829531278f57b3d60'],
    [github + 'csukuangfj/onnxruntime-libs/releases/download/v1.28.2/onnxruntime-ios-static-xcframework-1.28.2.xcframework.zip', '2c2299acbb461d26d4bac4bc85985d40e7c7177ed6072703ae0846d88b0b4599'],
  ],
};
if (!Object.hasOwn(artifacts, platform)) throw Error('Expected android or ios');
for (const [url, hash] of artifacts[platform]) {
  const dir = platform === 'ios' ? 'ios/Runtime' : 'vendor/android';
  const archive = 'vendor/' + url.split('/').pop();
  if (!check) {
    mkdirSync(dir, { recursive: true });
    mkdirSync(dirname(archive), { recursive: true });
    if (!existsSync(archive)) execFileSync('curl', ['-fLsS', '--retry', '2', '--remove-on-error', url, '-o', archive]);
    const bytes = readFileSync(archive);
    if (createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('Invalid ' + archive);
    for (const [name, data] of Object.entries(unzipSync(bytes))) {
      if (name.includes('..') || name.startsWith('/') || name.endsWith('/')) continue;
      if (platform === 'android' && name !== 'classes.jar' && !name.startsWith('jni/')) continue;
      const path = dir + '/' + name;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
    }
    writeFileSync(dir + '/' + hash, 'verified');
  }
  if (!existsSync(dir + '/' + hash)) throw Error('Run node modules/offline-speech/prepare.mjs ' + platform);
}
if (platform === 'ios') {
  const header = 'ios/Runtime/c-api.h';
  if (!check) {
    execFileSync('curl', ['-fLsS', '--retry', '2', '--remove-on-error',
      'https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v2.0.2/sherpa-onnx/c-api/c-api.h', '-o', header]);
  }
  if (createHash('sha256').update(readFileSync(header)).digest('hex') !==
      '1f738de63a206328253ff471edda96b011fa1bd6f2a028f82967a7761abc2edd') {
    throw Error('Invalid sherpa-onnx C header');
  }
}
// The public builder only receives the inference libraries. Add weights before signing locally.
if (platform === 'ios' && process.env.SLATE_DEFER_MODEL === '1') process.exit(0);
const required = ['LICENSE', 'NOTICE', 'int8/tokens.txt', 'int8/encoder.onnx', 'int8/decoder.onnx', 'int8/joiner.onnx'];
for (const name of required) {
  const file = 'model/' + name;
  if (!existsSync(file) || statSync(file).size < (name.endsWith('.onnx') ? 1000000 : 1)) {
    throw Error('Missing VoxNexus-ASR-zh-28M-v1 file: ' + file);
  }
}
const manifest = 'model/int8/SHA256SUMS';
for (const [name, oid] of Object.entries(JSON.parse(readFileSync('model-hashes.json', 'utf8')))) {
  const bytes = readFileSync('model/' + name);
  const id = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
  if (id !== oid) throw Error('Unexpected VoxNexus file: ' + name);
}
{
  const sums = readFileSync(manifest, 'utf8').split(/\r?\n/);
  for (const name of required.slice(2)) {
    const hash = createHash('sha256').update(readFileSync('model/' + name)).digest('hex');
    if (!sums.some(line => line.startsWith(hash) && line.trim().endsWith(name.split('/')[1]))) throw Error('Invalid ' + name);
  }
}
