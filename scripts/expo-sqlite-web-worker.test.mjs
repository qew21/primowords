import assert from 'node:assert/strict';
import test from 'node:test';
import { patchSqliteWorkerOperationQueue } from './prepare-expo-sqlite-web-vfs.mjs';

const upstreamHandler = `self.onmessage = async (event: MessageEvent<SQLiteWorkerMessage>) => {
  let result = null;
  let error = null;
  try {
    const message = event.data;
    result = await handleMessageImpl(message);
  } catch (caught) { error = caught; }
  sendWorkerResult({ id: event.data.id, result, error });
};`;

test('the Expo worker waits for a pending SQLite operation before starting the next connection', async () => {
  const source = patchSqliteWorkerOperationQueue(upstreamHandler);
  assert.equal(patchSqliteWorkerOperationQueue(source), source);
  const messages = [];
  const operations = [];
  let rejectOpen;
  const open = new Promise((_resolve, reject) => { rejectOpen = reject; });
  const handleMessageImpl = async ({ id }) => {
    operations.push(id);
    return id === 'reading' ? open : 'study-ready';
  };
  const self = {};
  new Function('self', 'handleMessageImpl', 'sendWorkerResult', source.replace(': MessageEvent<SQLiteWorkerMessage>', ''))(
    self, handleMessageImpl, message => messages.push(message),
  );

  const reading = self.onmessage({ data: { id: 'reading' } });
  const study = self.onmessage({ data: { id: 'study' } });
  await Promise.resolve();
  assert.deepEqual(operations, ['reading']);
  const error = new Error('SQLite failed to open the first database');
  rejectOpen(error);
  await Promise.all([reading, study]);
  assert.deepEqual(operations, ['reading', 'study']);
  assert.deepEqual(messages, [
    { id: 'reading', result: null, error },
    { id: 'study', result: 'study-ready', error: null },
  ]);
});
