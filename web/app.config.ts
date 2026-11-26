import type { ExpoConfig } from 'expo/config';
import siteConfig from '../shared/public-site-config.json';

const config: ExpoConfig = {
  name: siteConfig.productNameZh,
  slug: siteConfig.expoSlug,
  version: '1.0.0',
  scheme: siteConfig.expoScheme,
  platforms: ['web'],
  experiments: { tsconfigPaths: false },
  web: {
    bundler: 'metro',
    favicon: './assets/favicon.png',
  },
  plugins: [
    ['expo-router', { root: '../client/app' }],
    'expo-secure-store',
    'expo-sqlite',
    ['expo-audio', { microphonePermission: false, recordAudioAndroid: false }],
  ],
};

export default config;
