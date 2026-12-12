import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { cases } from './cases.mjs';

export function options(args) {
  const { values } = parseArgs({ args, options: {
    case: { type: 'string' }, live: { type: 'boolean' }, 'max-calls': { type: 'string' },
    save: { type: 'string' }, replay: { type: 'string' },
  } });
  const ids = values.case?.split(',');
  const limit = values['max-calls'];
  if (values.live) {
    if (values.replay !== undefined || !ids || ids.length > 5 || !/^(?:[1-9]|[12]\d|30)$/.test(limit)) {
      throw new Error('Live requires --live --case ID[,ID] (1–5 cases) --max-calls N (1–30), without --replay.');
    }
  } else if (limit !== undefined) throw new Error('--max-calls requires --live.');
  if (values.replay !== undefined && (!values.replay || values.save !== undefined)) throw new Error('Replay needs a file and cannot overwrite recordings.');
  if (values.save !== undefined && !values.save.endsWith('.json')) throw new Error('Specify a new .json recording file.');
  return { ids, maxCalls: Number(limit), live: Boolean(values.live), replay: values.replay, save: values.save };
}

export function selectCases(ids) {
  if (!ids) return cases;
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error('Missing or duplicate case IDs.');
  return ids.map(id => {
    const item = cases.find(row => row.id === id);
    if (!item) throw new Error('Unknown evaluation case. See scripts/agent-eval/cases.mjs.');
    return item;
  });
}

export class TransportError extends Error {}

// Only this adapter can contact a provider. Ignore arbitrary URLs, cache
// settings, custom models and extra headers from the environment/recording.
export function radeon(runtime, maxCalls, apiKey, send = fetch) {
  if (runtime.RADEON_ENDPOINT !== 'https://developer.amd.com.cn/radeon/api/v1/chat/completions'
    || runtime.RADEON_MODEL !== 'DeepSeek-V4.1-Flash') throw new TransportError('Unexpected baseline provider or model.');
  if (!apiKey?.trim()) throw new TransportError('Set RADEON_API_KEY explicitly in the environment for --live.');
  if (!Number.isSafeInteger(maxCalls) || maxCalls < 1 || maxCalls > 30) throw new TransportError('Invalid request limit.');
  const key = apiKey.trim();
  let count = 0;
  return {
    get count() { return count; },
    async request(body, signal) {
      if (count >= maxCalls) throw new TransportError('Live budget exhausted before sending another request.');
      const { thinking, ...common } = body;
      const wire = { ...common, model: runtime.RADEON_MODEL, stream: false, max_tokens: body.max_tokens ?? 2048,
        ...(thinking?.type === 'disabled' ? { chat_template_kwargs: { thinking: false } } : {}) };
      count++;
      let response;
      try {
        response = await send(runtime.RADEON_ENDPOINT, {
          method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
          headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(wire),
        });
      } catch { throw new TransportError('Radeon request failed or timed out.'); }
      if (!response.ok) throw new TransportError('Radeon returned HTTP ' + response.status + '.');
      const payload = await response.json().catch(() => { throw new TransportError('Invalid Radeon JSON.'); });
      const choice = payload?.choices?.[0];
      const message = choice?.message;
      if (!message || typeof message !== 'object') throw new TransportError('Radeon did not return a message.');
      const priced = runtime.normalizeStoryModelUsage(payload.usage, true);
      const output = {
        content: typeof message.content === 'string' ? message.content : null,
        tool_calls: Array.isArray(message.tool_calls) ? message.tool_calls.map(call => ({
          id: call?.id, type: call?.type,
          function: { name: call?.function?.name, arguments: call?.function?.arguments },
        })) : undefined,
        refusal: Boolean(message.refusal),
        finish_reason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
        usage: priced ?? runtime.normalizeStoryModelUsage(payload.usage),
        estimatedCost: priced && runtime.estimateStoryModelCost(runtime.RADEON_ENDPOINT, runtime.RADEON_MODEL, priced),
      };
      if (JSON.stringify(output).includes(JSON.stringify(key).slice(1, -1))) throw new TransportError('Refused a response containing credentials.');
      return output;
    },
  };
}

export function suiteMetadata(runtime) {
  return { schema: 1, model: runtime.RADEON_MODEL, endpoint: runtime.RADEON_ENDPOINT,
    revision: runtime.revision, questionRevision: runtime.questionRevision };
}

export function validateReplay(runtime, recording) {
  const metadata = suiteMetadata(runtime);
  if (!['stub', 'live'].includes(recording?.mode) || Object.entries(metadata).some(([key, value]) => recording[key] !== value)
    || !Array.isArray(recording.results) || recording.results.some(result => !result || !Array.isArray(result.calls))) {
    throw new TransportError('Recording format, model or bundled content mismatch.');
  }
  return selectCases(recording.results.map(result => result.id));
}

export function trace(calls, live, replay) {
  return {
    async request(body, signal, simulate) {
      const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
      if (replay) {
        const saved = replay.calls[calls.length];
        if (!saved?.response || saved.digest !== digest) throw new TransportError('Replay request mismatch or missing response.');
        calls.push(saved);
        return saved.response;
      }
      const start = performance.now();
      const response = live ? await live.request(body, signal) : simulate();
      calls.push({ digest, ms: Math.round(performance.now() - start), response });
      return response;
    },
    finish() {
      if (replay && replay.calls.length !== calls.length) throw new TransportError('Unused responses in replay.');
    },
  };
}

export function metrics(calls) {
  const usage = calls.map(call => call.response.usage).filter(Boolean);
  const costs = calls.map(call => call.response.estimatedCost).filter(Boolean);
  return {
    reported: usage.length,
    input: usage.reduce((n, item) => n + item.inputTokens, 0),
    cached: usage.reduce((n, item) => n + item.cacheHitInputTokens, 0),
    output: usage.reduce((n, item) => n + item.outputTokens, 0),
    priced: costs.length,
    estimatedPts: costs.length ? Number(costs.reduce((n, item) => n + item.minimum, 0).toFixed(12)) : null,
  };
}
