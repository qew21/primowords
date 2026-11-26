import fs from 'node:fs/promises';
import path from 'node:path';

function parseEnvValue(rawValue) {
  const value = rawValue.trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value.replace(/\s+#.*$/, '').trim();
}

export async function loadWebEnvironment(webRoot) {
  const filename = path.join(webRoot, '.env.local');
  let source;
  try {
    source = await fs.readFile(filename, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }

  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = parseEnvValue(match[2]);
  }
}

export function getWebEnvironment(contentRevision = process.env.EXPO_PUBLIC_CONTENT_REVISION ?? process.env.EXPO_PUBLIC_EDGE_CONTENT_REVISION) {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL?.trim() ?? '';
  const localModeValue = process.env.EXPO_PUBLIC_LOCAL_MODE?.trim() ?? 'false';
  const contentBaseUrl = process.env.EXPO_PUBLIC_CONTENT_BASE_URL?.trim()
    ?? process.env.EXPO_PUBLIC_EDGE_CONTENT_BASE_URL?.trim()
    ?? '';
  const normalizedContentRevision = contentRevision?.trim() ?? '';

  if (!['true', 'false'].includes(localModeValue)) throw new Error('EXPO_PUBLIC_LOCAL_MODE must be either true or false.');
  if (!apiUrl && localModeValue !== 'true') throw new Error('EXPO_PUBLIC_API_URL is required unless EXPO_PUBLIC_LOCAL_MODE=true.');
  if (!/^[a-f0-9]{20}$/.test(normalizedContentRevision)) {
    throw new Error('EXPO_PUBLIC_CONTENT_REVISION must be a 20-character lowercase hex revision.');
  }

  const validateOrigin = (name, value) => {
    if (!value) return;
    let parsed;
    try { parsed = new URL(value); }
    catch (error) { throw new Error(`${name} must be an http(s) origin.`, { cause: error }); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
      throw new Error(`${name} must be an http(s) origin without a path or credentials.`);
    }
  };
  validateOrigin('EXPO_PUBLIC_API_URL', apiUrl);
  validateOrigin('EXPO_PUBLIC_CONTENT_BASE_URL', contentBaseUrl);

  return {
    apiUrl,
    apiEnvironment: process.env.EXPO_PUBLIC_API_ENVIRONMENT?.trim() || 'custom',
    localMode: localModeValue === 'true',
    contentBaseUrl,
    contentRevision: normalizedContentRevision,
  };
}
