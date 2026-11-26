import { generateLegalPages } from './generate-legal-pages.mjs';
import { prepareExpoSqliteWebVfs } from './prepare-expo-sqlite-web-vfs.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getWebEnvironment, loadWebEnvironment } from './web-environment.mjs';

await generateLegalPages({ verify: true });

const root = process.cwd();
const webRoot = path.join(root, 'web');
const outputRoot = process.env.EXPO_WEB_OUTPUT_DIR
  ? path.resolve(process.env.EXPO_WEB_OUTPUT_DIR)
  : path.join(root, 'public', 'expo');
const allowedParent = process.env.EXPO_WEB_OUTPUT_DIR ? path.join(root, 'dist') : path.join(root, 'public');
const expectedParent = `${allowedParent}${path.sep}`;
if (!outputRoot.startsWith(expectedParent)) {
  throw new Error(`Refusing to replace an unexpected Expo output path: ${outputRoot}`);
}

await prepareExpoSqliteWebVfs();
await loadWebEnvironment(webRoot);
const webEnvironment = getWebEnvironment();
await fs.rm(outputRoot, { recursive: true, force: true });
const expoCli = path.join(webRoot, 'node_modules', 'expo', 'bin', 'cli');
const child = spawn(process.execPath, [expoCli, 'export', '--platform', 'web', '--output-dir', outputRoot, '--clear'], {
  cwd: webRoot,
  env: {
    ...process.env,
    EXPO_PUBLIC_API_URL: webEnvironment.apiUrl,
    EXPO_PUBLIC_API_ENVIRONMENT: webEnvironment.apiEnvironment,
    EXPO_PUBLIC_LOCAL_MODE: String(webEnvironment.localMode),
    EXPO_PUBLIC_CONTENT_BASE_URL: webEnvironment.contentBaseUrl,
    EXPO_PUBLIC_CONTENT_REVISION: webEnvironment.contentRevision,
  },
  stdio: 'inherit',
});
const exitCode = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', resolve);
});
if (exitCode !== 0) process.exit(Number(exitCode) || 1);
