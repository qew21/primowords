module.exports = function routeSqliteWasmToPublicAssets(asset) {
  if (asset.type !== 'wasm' || asset.name !== 'wa-sqlite') return asset;

  // Keep the SQLite WebAssembly binary beside Expo's public assets so the
  // generated worker can request it directly on static hosting.
  return { ...asset, httpServerLocation: '/assets/assets' };
};
