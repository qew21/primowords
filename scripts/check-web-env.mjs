import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getWebEnvironment, loadWebEnvironment } from './web-environment.mjs';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webRoot = path.join(workspaceRoot, 'web');
await loadWebEnvironment(webRoot);
getWebEnvironment();
console.log('[web-env] Web API mode and static-content configuration are valid.');
