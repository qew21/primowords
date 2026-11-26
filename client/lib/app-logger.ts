import { Platform } from 'react-native';
import { appendPersistentAppLog } from './app-log-file';

type AppLogLevel = 'log' | 'info' | 'warn' | 'error';

type AppLogEntry = {
  timestamp: number;
  level: AppLogLevel;
  message: string;
};

// Inlined at bundle time. Build with EXPO_PUBLIC_DEBUG_PERF=1 to enable verbose
// quest-loading perf logs and local log export.
export const PERF_DEBUG_ENABLED = process.env.EXPO_PUBLIC_DEBUG_PERF === '1';

const MAX_BUFFERED_LINES = 2000;
const MAX_LINE_LENGTH = 1200;
const entries: AppLogEntry[] = [];

function redact(value: string) {
  return value
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
    .replace(/((?:authorization|token|password|cookie)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^,}\s]+)/gi, '$1"[REDACTED]"');
}

function serialize(value: unknown) {
  if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
  if (typeof value === 'string') return value;
  if (typeof value === 'undefined') return 'undefined';
  try {
    const seen = new WeakSet<object>();
    return JSON.stringify(value, (key, nested) => {
      if (/authorization|token|password|cookie/i.test(key)) return '[REDACTED]';
      if (nested && typeof nested === 'object') {
        if (seen.has(nested)) return '[Circular]';
        seen.add(nested);
      }
      return nested;
    });
  } catch {
    return String(value);
  }
}

export function recordAppLog(level: AppLogLevel, values: unknown[], timestamp = Date.now()) {
  const message = redact(values.map(serialize).join(' '));
  const lines = message.split(/\r?\n/);
  for (const line of lines) {
    const entry = { timestamp, level, message: line.slice(0, MAX_LINE_LENGTH) };
    entries.push(entry);
    appendPersistentAppLog(`${new Date(timestamp).toISOString()} ${level.toUpperCase()} ${entry.message}\n`);
  }
  if (entries.length > MAX_BUFFERED_LINES) entries.splice(0, entries.length - MAX_BUFFERED_LINES);
}

export function getRecentAppLogs({
  now = Date.now(),
  sinceMs = 10 * 60 * 1000,
  maxLines = 1000,
  maxChars = 60_000,
}: {
  now?: number;
  sinceMs?: number;
  maxLines?: number;
  maxChars?: number;
} = {}) {
  const recent = entries
    .filter((entry) => entry.timestamp >= now - sinceMs && entry.timestamp <= now)
    .slice(-Math.max(0, maxLines));
  const output: string[] = [];
  let characters = 0;
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const entry = recent[index];
    const line = `${new Date(entry.timestamp).toISOString()} ${entry.level.toUpperCase()} ${entry.message}`;
    if (characters + line.length + 1 > maxChars) break;
    output.unshift(line);
    characters += line.length + 1;
  }
  return output;
}

type InstrumentedConsole = Console & { __primoWordsLoggerInstalled?: boolean };

export function installAppLogger() {
  const target = console as InstrumentedConsole;
  if (target.__primoWordsLoggerInstalled) return;
  target.__primoWordsLoggerInstalled = true;
  const originalHarmonyErrorSink = target.warn.bind(target);
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const original = target[level].bind(target);
    target[level] = ((...values: unknown[]) => {
      recordAppLog(level, values);
      // RNOH treats console.error as an uncaught fatal error and replaces the
      // entire app with its red error screen, even when a feature has already
      // caught and rendered a recoverable error. Keep it recorded locally and
      // visible in hilog as a warning on Harmony. Android/iOS remain unchanged.
      if (level === 'error' && (Platform.OS as string) === 'harmony') originalHarmonyErrorSink(...values);
      else original(...values);
    }) as Console[typeof level];
  }
}

export function clearAppLogsForTests() {
  entries.splice(0, entries.length);
}
