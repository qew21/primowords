import { open, readFile } from 'node:fs/promises';
import { createRuntime } from './runtime.mjs';
import { evaluate } from './evaluate.mjs';
import { metrics, options, deepseek, selectCases, suiteMetadata, trace, TransportError, validateReplay } from './transport.mjs';

function report(record, title) {
  const failures = record.checks?.filter(check => !check.ok) ?? [];
  const success = !record.error && !failures.length;
  const score = record.checks ? (record.checks.length - failures.length) + '/' + record.checks.length : 'incomplete';
  console.log([success ? 'PASS' : 'FAIL', record.id, score, record.ms + 'ms', record.error,
    ...failures.map(check => check.label)].filter(Boolean).join('  '));
  if (title === 'live') console.log(JSON.stringify({
    calls: record.attempts, ...record.metrics, review: record.review, answer: record.answer,
    sources: record.sources, practice: record.practice,
  }));
  return success;
}

async function run() {
  const config = options(process.argv.slice(2));
  const selected = selectCases(config.ids);
  const runtime = await createRuntime();
  const replay = config.replay ? JSON.parse(await readFile(config.replay, 'utf8')) : null;
  const recorded = config.replay ? validateReplay(runtime, replay) : null;
  const items = recorded && !config.ids ? recorded : selected;
  if (recorded && items.some(item => !recorded.includes(item))) throw new Error('Case not present in recording.');
  const live = config.live ? deepseek(runtime, config.maxCalls, process.env.DEEPSEEK_API_KEY) : null;
  const mode = replay?.mode ?? (live ? 'live' : 'stub');
  const result = { ...suiteMetadata(runtime), mode, results: [] };
  const destination = config.save && await open(config.save, 'wx', 0o600);
  let passed = 0;
  console.log(replay ? 'Offline replay of ' + mode : mode, result.model, items.length + ' cases',
    live ? 'Live request limit: ' + config.maxCalls : 'No network');
  try {
    for (const item of items) {
      const record = { id: item.id, question: item.question, review: item.review, calls: [] };
      const prior = replay?.results.find(row => row.id === item.id);
      const transport = trace(record.calls, live, prior);
      const start = performance.now();
      const before = live?.count;
      let halt = false;
      try {
        const { turn, checks, practice } = await evaluate(runtime, item, transport.request, mode);
        transport.finish();
        Object.assign(record, { checks, answer: turn.reply, sources: turn.sources, practice });
      } catch (error) {
        // Never log an entire exception, provider payload or diagnostic request.
        halt = error instanceof TransportError && Boolean(live);
        record.error = error instanceof TransportError || mode === 'stub' ? error.message : 'Agent failed to validate or complete the turn.';
      }
      record.ms = prior?.ms ?? Math.round(performance.now() - start);
      record.attempts = live ? live.count - before : prior?.attempts ?? record.calls.length;
      record.metrics = metrics(record.calls);
      result.results.push(record);
      if (report(record, mode)) passed++;
      if (halt) break;
    }
    result.summary = {
      mode: replay ? 'replay-' + mode : mode, networkRequests: live?.count ?? 0,
      passed, requested: items.length, skipped: items.length - result.results.length,
      attempts: result.results.reduce((n, row) => n + row.attempts, 0),
      ...metrics(result.results.flatMap(row => row.calls)) };
    if (replay) console.log('Showing recorded usage and latency. No new model charges.');
    console.log(mode === 'stub' ? 'Offline contracts only. No model-quality score.' : 'Automated checks only. Manual review required.',
      JSON.stringify(result.summary));
    if (destination) await destination.writeFile(JSON.stringify(result, null, 2) + '\n');
    if (passed !== items.length) process.exitCode = 1;
  } finally {
    await destination?.close();
  }
}

run().catch(error => {
  console.error(error instanceof SyntaxError ? 'Invalid JSON or module syntax.' : error.message);
  process.exitCode = 1;
});
