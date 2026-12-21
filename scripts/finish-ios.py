"""Add authorized speech resources to an unsigned device build without unpacking the app."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import shutil
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SPEECH = ROOT / 'modules' / 'offline-speech'
RELEASE = ROOT / 'release'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def resources():
    model = SPEECH / 'model'
    for name, expected in json.loads((SPEECH / 'model-hashes.json').read_text()).items():
        data = (model / name).read_bytes()
        blob = f'blob {len(data)}'.encode() + b'\0' + data
        require(hashlib.sha1(blob).hexdigest() == expected, f'Wrong file: {name}')
    sums = {line.split()[1]: line.split()[0]
            for line in (model / 'int8/SHA256SUMS').read_text().splitlines() if line.strip()}
    result = {}
    for name in ('tokens.txt', 'encoder.onnx', 'decoder.onnx', 'joiner.onnx'):
        data = (model / 'int8' / name).read_bytes()
        require(hashlib.sha256(data).hexdigest() == sums[name], f'Wrong file: {name}')
        result[name] = data
    for name in ('LICENSE', 'NOTICE'):
        data = (model / name).read_bytes()
        require(b'VoxNexus' in data, f'Invalid {name}')
        result[name] = data
    return result


def finish(source):
    files = resources()
    RELEASE.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=RELEASE) as temp:
        base = Path(temp) / 'unsigned.ipa'
        if source.suffix.lower() == '.zip':
            with zipfile.ZipFile(source) as artifact:
                entries = [n for n in artifact.namelist() if n.endswith('-ios-base.ipa')]
                require(len(entries) == 1, 'Expected a single iOS base IPA')
                with artifact.open(entries[0]) as src, base.open('wb') as dest:
                    shutil.copyfileobj(src, dest)
        else:
            shutil.copyfile(source, base)
        with zipfile.ZipFile(base, 'a') as ipa:
            names = ipa.namelist()
            plists = [n for n in names if re.fullmatch(r'Payload/[^/]+\.app/Info\.plist', n)]
            require(len(plists) == 1, 'Expected one application')
            root = plists[0][:-len('Info.plist')]
            info = plistlib.loads(ipa.read(plists[0]))
            config = json.loads((ROOT / 'app.json').read_text(encoding='utf-8'))['expo']
            require(info['CFBundleIdentifier'] == config['ios']['bundleIdentifier'], 'Wrong app')
            version = info['CFBundleShortVersionString']
            require(version == config['version'], 'App and checkout versions differ')
            require(info['CFBundleSupportedPlatforms'] == ['iPhoneOS'], 'Not an iPhone build')
            require(ipa.getinfo(root + info['CFBundleExecutable']).external_attr >> 16 & 0o111,
                    'App executable permission missing')
            require(root + 'main.jsbundle' in names, 'Missing offline JavaScript bundle')
            require(root + '_CodeSignature/CodeResources' not in names, 'Already signed')
            bundle = root + 'SlateSpeech.bundle/'
            require(not any(n.startswith(bundle) for n in names), 'Already contains speech resources')
            for name, data in files.items():
                item = zipfile.ZipInfo(bundle + name, ipa.getinfo(plists[0]).date_time)
                item.create_system = 3
                item.external_attr = 0o100644 << 16
                ipa.writestr(item, data, compress_type=zipfile.ZIP_DEFLATED)
        with zipfile.ZipFile(base) as ipa:
            require(ipa.testzip() is None, 'Corrupt IPA')
            for name, data in files.items():
                require(ipa.read(bundle + name) == data, f'Corrupt {name}')
        output = RELEASE / f'slate-{version}-ios-unsigned.ipa'
        base.replace(output)
        print(output, hashlib.sha256(output.read_bytes()).hexdigest())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('artifact', type=Path)
    finish(parser.parse_args().artifact)
