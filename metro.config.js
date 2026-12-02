// Metro 配置：仅 web 平台把原生模块换成垫片，原生构建完全不受影响。
const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const config = getDefaultConfig(__dirname);
const defaultResolve = config.resolver.resolveRequest;

const WEB_ALIASES = {
  'expo-file-system': 'src/lib/web-file-system.ts',
  'expo-video-thumbnails': 'src/lib/web-video-thumbnails.ts',
};

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && WEB_ALIASES[moduleName]) {
    return {
      type: 'sourceFile',
      filePath: path.resolve(__dirname, WEB_ALIASES[moduleName]),
    };
  }
  return (defaultResolve ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
