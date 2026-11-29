/* eslint-disable @typescript-eslint/no-require-imports -- This is intentionally a CommonJS test. */
const assert = require('node:assert/strict');
const test = require('node:test');
const wordFormIndex = require('./word-forms.generated.json');
const { assertWordFormIndexRevision } = require('./study-word-forms.js');

test('accepts the matching Ghosun dictionary revision', () => {
  assert.doesNotThrow(() => assertWordFormIndexRevision(wordFormIndex.ghosunRevision));
});

test('keeps a mismatched revision visible even when a demo dictionary is empty', () => {
  assert.throws(() => assertWordFormIndexRevision('demo-content-revision'), /版本不匹配/u);
});
