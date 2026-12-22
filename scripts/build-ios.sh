#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export SLATE_DEFER_MODEL=1
export NODE_BINARY="$(command -v node)"
xcodebuild -version
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
xcrun --sdk macosx swiftc modules/capture-kit/ios/CaptureChecks.swift scripts/check-ios-capture.swift \
  -o "$stage/check-ios-capture"
"$stage/check-ios-capture"
node modules/offline-speech/prepare.mjs ios
python3 scripts/ios-libraries.py
npx expo prebuild --platform ios --no-install
(cd ios && pod install)
workspace="$(find ios -maxdepth 1 -name '*.xcworkspace' -print -quit)"
scheme="$(basename "$workspace" .xcworkspace)"
test -n "$scheme"
export NODE_ENV=production
echo "Compiling $scheme for arm64 iPhoneOS"
if ! xcodebuild -workspace "$workspace" -scheme "$scheme" -configuration Release \
  -destination 'generic/platform=iOS' -sdk iphoneos -derivedDataPath "$stage/build" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
  COMPILER_INDEX_STORE_ENABLE=NO ONLY_ACTIVE_ARCH=NO ARCHS=arm64 \
  build > "$stage/build.log" 2>&1; then
  grep -E 'error:|Undefined symbols|ld: |fatal error|referenced from:|undefined symbol' "$stage/build.log" | tail -80 || true
  tail -25 "$stage/build.log"
  exit 1
fi
app="$(find "$stage/build/Build/Products/Release-iphoneos" -maxdepth 1 -name '*.app' -print -quit)"
test -f "$app/main.jsbundle"
test ! -e "$app/SlateSpeech.bundle"
exe="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Info.plist")"
lipo "$app/$exe" -verify_arch arm64
mkdir -p "$stage/Payload" release
cp -R "$app" "$stage/Payload/"
dest="$PWD/release/slate-$(node -p "require('./app.json').expo.version")-ios-base.ipa"
(cd "$stage" && COPYFILE_DISABLE=1 /usr/bin/zip -qry "$dest" Payload)
shasum -a 256 "$dest"
