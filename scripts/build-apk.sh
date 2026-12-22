#!/usr/bin/env bash
set -euo pipefail

VERSION="${1:?用法: build-apk.sh <version> <versionCode>}"
CODE="${2:?用法: build-apk.sh <version> <versionCode>}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(dirname "$SCRIPT_DIR")"
DEST="$HOME/slate"

if [[ ! -d "$DEST/android" ]]; then
  echo "WSL 里找不到 $DEST/android。" >&2
  echo "请先按 README 的 WSL 构建步骤生成并配置一次 Android 工程。" >&2
  exit 1
fi

export JAVA_HOME="$HOME/tools/jdk"
export ANDROID_HOME="$HOME/tools/android-sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$HOME/tools/node/bin:$JAVA_HOME/bin:$PATH"

echo "==> 同步源码到 $DEST（保留 WSL 的 android 工程和 node_modules）"
tar -C "$SRC" \
  --exclude=./modules/offline-speech/vendor/validation --exclude=./modules/offline-speech/vendor/ios --exclude=./modules/offline-speech/vendor/*.aar --exclude=./modules/offline-speech/vendor/*.zip \
  --exclude=./node_modules --exclude=./.git --exclude=./dist --exclude=./dist-web \
  --exclude=./.expo --exclude=./android --exclude=./release --exclude=./.ai \
  -cf - . | tar -C "$DEST" -xf -

echo "==> 在已有 Android 工程中刷新图标、启动屏等原生配置"
cd "$DEST"
./node_modules/.bin/expo prebuild --platform android --no-install --no-clean

echo "==> 写入版本 versionCode=$CODE versionName=$VERSION"
sed -i -E "s/versionCode [0-9]+/versionCode ${CODE}/; s/versionName \"[^\"]*\"/versionName \"${VERSION}\"/" \
  "$DEST/android/app/build.gradle"

cd "$DEST/android"
echo "==> 开始构建 arm64 release APK"
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --console=plain

APK="$DEST/android/app/build/outputs/apk/release/app-release.apk"
if [[ ! -f "$APK" ]]; then
  echo "构建结束但没有找到 $APK" >&2
  exit 1
fi

mkdir -p "$SRC/release"
TARGET="$SRC/release/slate-${VERSION}-arm64-release.apk"
cp "$APK" "$TARGET"

AAPT="$(ls "$ANDROID_HOME"/build-tools/*/aapt2 2>/dev/null | tail -1)"
echo ""
echo "==> 产物"
ls -lh "$TARGET"
if [[ -n "$AAPT" ]]; then
  "$AAPT" dump badging "$TARGET" | sed -n '1p'
fi
sha256sum "$TARGET"
