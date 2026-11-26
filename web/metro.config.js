/* eslint-disable @typescript-eslint/no-require-imports -- Expo CLI loads Metro config as CommonJS. */
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const webRoot = __dirname;
const workspaceRoot = path.resolve(webRoot, '..');
const config = getDefaultConfig(webRoot);
config.resolver.assetExts = [...new Set([...config.resolver.assetExts, 'db', 'gz', 'pack', 'wasm'])];
config.transformer.assetPlugins = [
  ...(config.transformer.assetPlugins || []),
  path.join(webRoot, 'metro-static-wasm-asset.js'),
];
config.watchFolders = [...new Set([...(config.watchFolders || []), workspaceRoot])];
config.resolver.nodeModulesPaths = [
  path.join(webRoot, 'node_modules'),
  path.join(workspaceRoot, 'node_modules'),
];
const clientRoot = path.join(workspaceRoot, 'client');
const platformNodeModules = path.join(webRoot, 'node_modules');
const platformRuntimePackages = ['react', 'react-dom', 'react-native', 'react-native-web'];
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const runtimePackage = platformRuntimePackages.find((name) => (
    moduleName === name || moduleName.startsWith(`${name}/`)
  ));
  if (runtimePackage) {
    const target = path.join(platformNodeModules, moduleName);
    const relativeTarget = path.relative(path.dirname(context.originModulePath), target).replaceAll(path.sep, '/');
    const request = relativeTarget.startsWith('.') ? relativeTarget : `./${relativeTarget}`;
    return context.resolveRequest(context, request, platform);
  }
  if (moduleName.startsWith('@/')) {
    const target = path.resolve(clientRoot, moduleName.slice(2));
    if (target !== clientRoot && !target.startsWith(`${clientRoot}${path.sep}`)) {
      throw new Error(`Invalid shared client import: ${moduleName}`);
    }
    const relativeTarget = path.relative(path.dirname(context.originModulePath), target).replaceAll(path.sep, '/');
    const request = relativeTarget.startsWith('.') ? relativeTarget : `./${relativeTarget}`;
    return context.resolveRequest(context, request, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};
const escapedWorkspaceRoot = workspaceRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
config.resolver.blockList = [
  new RegExp(`${escapedWorkspaceRoot}[\\\\/]harmony[\\\\/].*`),
  new RegExp(`${escapedWorkspaceRoot}[\\\\/]\\.next[\\\\/].*`),
  new RegExp(`${escapedWorkspaceRoot}[\\\\/]public[\\\\/]data[\\\\/].*`),
  new RegExp(`${escapedWorkspaceRoot}[\\\\/]public[\\\\/]deck-media[\\\\/].*`),
  new RegExp(`${escapedWorkspaceRoot}[\\\\/]web[\\\\/]public[\\\\/]local-content[\\\\/].*`),
];

module.exports = config;
