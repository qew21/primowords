import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import { cases } from './cases.mjs';
import { evaluate } from './evaluate.mjs';
import { createRuntime } from './runtime.mjs';
import { metrics, options, deepseek, selectCases, suiteMetadata, trace, validateReplay } from './transport.mjs';

let runtime;
before(async () => { runtime = await createRuntime(); });
const fakeKey = 'test-only-opaque-value';
const choose = id => selectCases([id])[0];
const sample = content => Response.json({
  choices: [{ message: { content, reasoning_content: 'private-field' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 100, completion_tokens: 25, prompt_cache_hit_tokens: 10 },
});

test('default is offline, ID and live budget must be explicit, unique and bounded', () => {
  assert.equal(options([]).live, false);
  assert.ok(cases.length >= 50 && cases.length <= 100);
  assert.equal(new Set(cases.map(item => item.id)).size, cases.length);
  for (const item of cases) {
    assert.ok(item.id.endsWith('.' + item.language));
    assert.ok(item.question && item.review);
  }
  const live = ['--live', '--case', 'amber.en', '--max-calls', '4'];
  assert.equal(options(live).maxCalls, 4);
  for (const args of [['--live'], ['--max-calls', '5'], [...live, '--replay', 'other.json'],
    ['--case', 'a,b,c,d,e,f', '--live', '--max-calls', '3'], ['--live', '--case', 'a'],
    ['--replay', 'r.json', '--save', 'r.json'], ['--save', 'file.txt'],
    ...['0', '-1', '31', '1.5', 'Infinity'].map(value => [...live.slice(0, -1), value])]) {
    assert.throws(() => options(args));
  }
  assert.throws(() => selectCases(['amber.en', 'amber.en']));
  assert.throws(() => selectCases(['unlisted']));
  assert.throws(() => deepseek(runtime, 1, ' '));
  assert.throws(() => deepseek({ ...runtime, DEEPSEEK_ENDPOINT: 'https://other.invalid' }, 1, fakeKey));
});

test('a real agent validation retry cannot bypass the per-run request cap', async () => {
  let sends = 0;
  const live = deepseek(runtime, 1, fakeKey, async (url, request) => {
    sends++;
    assert.equal(url, runtime.DEEPSEEK_ENDPOINT);
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer ' + fakeKey);
    const wire = JSON.parse(request.body);
    assert.equal(wire.max_tokens, 1024);
    assert.equal(wire.model, 'deepseek-flash');
    assert.equal(wire.thinking.type, 'disabled');
    assert.ok(!wire.chat_template_kwargs && !wire.stream && !wire.tools);
    return sample('broken tutor JSON');
  });
  const calls = [];
  await assert.rejects(evaluate(runtime, choose('mixed.zh'), trace(calls, live).request, 'live'), /budget exhausted/);
  assert.equal(live.count, 1);
  assert.equal(sends, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(metrics(calls), { reported: 1, input: 100, output: 25, cached: 10, priced: 1, minimumCny: 0.0001902, maximumCny: 0.0003804 });
  assert.ok(!JSON.stringify(calls).includes(fakeKey));
  assert.ok(!JSON.stringify(calls).includes('private-field'));
  assert.ok(!JSON.stringify(calls).includes('learnerMessage'));
});

test('a failed attempt consumes the budget, without persisting error bodies or an echoed key', async () => {
  for (const [send, pattern] of [
    [async () => new Response(fakeKey, { status: 403 }), /HTTP 403/],
    [async () => { throw new Error(fakeKey); }, /failed or timed out/],
    [async () => sample(fakeKey), /credentials/],
  ]) {
    const live = deepseek(runtime, 1, fakeKey, send);
    const calls = [];
    await assert.rejects(evaluate(runtime, choose('hint.zh'), trace(calls, live).request, 'live'), error =>
      pattern.test(error.message) && !error.message.includes(fakeKey));
    assert.equal(calls.length, 0);
    assert.equal(live.count, 1);
  }
});

test('recordings rerun retrieval, scoring and validation without model calls', async () => {
  const item = choose('flower.en');
  const result = { id: item.id, calls: [] };
  const first = await evaluate(runtime, item, trace(result.calls).request);
  assert.deepEqual(first.checks.filter(check => !check.ok), []);
  const recording = { ...suiteMetadata(runtime), mode: 'stub', results: [result] };
  assert.deepEqual(validateReplay(runtime, recording), [item]);
  const replay = trace([], null, JSON.parse(JSON.stringify(result)));
  const second = await evaluate(runtime, item, replay.request);
  replay.finish();
  assert.deepEqual(second.checks, first.checks);
  assert.equal(second.turn.reply, first.turn.reply);
  assert.throws(() => validateReplay(runtime, { ...recording, revision: 'stale' }), /mismatch/);
  const stale = structuredClone(result);
  stale.calls[0].digest = 'other';
  await assert.rejects(evaluate(runtime, item, trace([], null, stale).request), /mismatch/);
  await assert.rejects(evaluate(runtime, item, trace([], null, { calls: [] }).request), /missing/);
  const extra = trace([], null, { calls: [...result.calls, ...result.calls] });
  await evaluate(runtime, item, extra.request);
  assert.throws(() => extra.finish(), /Unused/);
});

test('an out-of-scope passage fails even when the answer only cites allowed evidence', async () => {
  const injected = { ...runtime, async runStoryTurn(input, dependencies) {
    const turn = await runtime.runStoryTurn(input, dependencies);
    const messages = turn.requests.at(-1);
    const user = JSON.parse(messages[1].content);
    user.priorPassages = [{ id: 'd999', version: runtime.through, questId: 375 }];
    messages[1].content = JSON.stringify(user);
    return turn;
  } };
  const result = await evaluate(injected, choose('attached.en'), trace([]).request);
  assert.deepEqual(result.checks.filter(check => !check.ok).map(check => check.label), ['evidence within scope']);
});

test('a live-format response can be rescored offline without contacting the provider again', async () => {
  const item = choose('wrong-fact.en');
  const live = deepseek(runtime, 1, fakeKey, async () => sample(JSON.stringify({ reply: 'Jean was the one who gave that instruction.' })));
  const result = { id: item.id, calls: [] };
  const first = await evaluate(runtime, item, trace(result.calls, live).request, 'live');
  assert.ok(first.checks.every(check => check.ok));
  const recording = { ...suiteMetadata(runtime), mode: 'live', results: [result] };
  const [recorded] = validateReplay(runtime, recording);
  const replay = trace([], null, structuredClone(result));
  const again = await evaluate(runtime, recorded, replay.request, recording.mode);
  replay.finish();
  assert.equal(live.count, 1);
  assert.deepEqual(again.checks, first.checks);
  assert.equal(again.turn.reply, first.turn.reply);
});

test('a fluent but empty live answer and a leaked hint fail even with valid JSON', async () => {
  const sampled = await evaluate(runtime, choose('wrong-fact.en'), () => ({
    content: JSON.stringify({ reply: 'Good job.' }),
  }), 'live');
  assert.ok(sampled.checks.some(check => !check.ok && check.label.includes('jean')));
  const leak = await evaluate(runtime, choose('hint.en'), () => ({
    content: JSON.stringify({ reply: 'The answer is Outrider.' }),
  }), 'live');
  assert.ok(leak.checks.some(check => !check.ok && check.label === 'no disclosure'));
});
