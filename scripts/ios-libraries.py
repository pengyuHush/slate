"""Select the iPhoneOS static archives from the two pinned XCFrameworks."""
from pathlib import Path
import plistlib
import shutil
import subprocess

runtime = Path('modules/offline-speech/ios/Runtime')
selected = set()
for path in runtime.rglob('*.xcframework'):
    if not path.is_dir() or '__MACOSX' in path.parts:
        continue
    plist = plistlib.loads((path / 'Info.plist').read_bytes())
    device, = [item for item in plist['AvailableLibraries']
               if item['SupportedPlatform'] == 'ios' and not item.get('SupportedPlatformVariant')
               and 'arm64' in item['SupportedArchitectures']]
    library = path / device['LibraryIdentifier'] / device['LibraryPath']
    if library.is_dir():
        info = plistlib.loads((library / 'Info.plist').read_bytes())
        library = library / info['CFBundleExecutable']
    print('Checking', library, flush=True)
    subprocess.run(['lipo', library, '-verify_arch', 'arm64'], check=True)
    name = 'sherpa' if 'sherpa' in path.stem.lower() else 'ort'
    target = runtime / f'libslate_{name}.a'
    with library.open('rb') as binary:
        thin_archive = binary.read(8) == b'!<arch>\n'
    if thin_archive:
        shutil.copyfile(library, target)
    else:
        subprocess.run(['lipo', library, '-thin', 'arm64', '-output', target], check=True)
    subprocess.run(['ar', '-t', target], check=True, stdout=subprocess.DEVNULL)
    selected.add(name)
if selected != {'sherpa', 'ort'}:
    raise RuntimeError(f'Missing iOS libraries: {selected}')
