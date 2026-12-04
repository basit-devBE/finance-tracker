// Metro config. The only customisation is for the WEB build: expo-sqlite on web needs
// `.wasm` bundled and a cross-origin-isolated page for SharedArrayBuffer. Android (the real
// app) is unaffected. Note: Expo's dev server serves the HTML page without these headers, so
// a browser preview of database screens also needs a header-adding proxy in front of it.
// Source: node_modules/expo-sqlite/skills/expo-sqlite/references/web-and-config.md
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

if (!config.resolver.assetExts.includes('wasm')) {
  config.resolver.assetExts.push('wasm');
}

const enhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, metroServer) => {
  const enhancedMiddleware = enhanceMiddleware ? enhanceMiddleware(middleware, metroServer) : middleware;
  return (req, res, next) => {
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    return enhancedMiddleware(req, res, next);
  };
};

module.exports = config;
