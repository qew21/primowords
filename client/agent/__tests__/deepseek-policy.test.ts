import { markGeneratedImage } from '../generated-image';
import { credentialId } from '../ai-account';
import { getReadingProgressSnapshot } from '../../lib/reading-progress';

jest.mock('../../lib/reading-progress', () => ({ getReadingProgressSnapshot: jest.fn() }));

test('a credential and its consent are isolated to the current account', () => {
  const snapshot = getReadingProgressSnapshot as jest.Mock;
  snapshot.mockReturnValue({ account: 'abc' });
  const first = credentialId();
  snapshot.mockReturnValue({ account: 'a-bc' });
  expect(credentialId()).not.toBe(first);
  snapshot.mockReturnValue({ account: null });
  expect(credentialId).toThrow('登录');
});

test('marks exported PNGs without altering the original image data', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAN0AAAAASUVORK5CYII=', 'base64');
  const out = Buffer.from(markGeneratedImage(png, 'sample-id'));
  const length = out.readUInt32BE(33);
  expect(out.toString('ascii',37,45)).toBe('iTXtAIGC');
  expect(JSON.parse(out.toString('utf8',50,41+length)).AIGC).toEqual({
    Label: '1', ContentProducer: expect.any(String), ProduceID: 'sample-id', ReservedCode1: '',
    ContentPropagator: '', PropagateID: '', ReservedCode2: '',
  });
  expect(out.subarray(45+length)).toEqual(png.subarray(33));
  expect(() => markGeneratedImage(png.subarray(0,30), 'invalid')).toThrow('图片标识');
});
