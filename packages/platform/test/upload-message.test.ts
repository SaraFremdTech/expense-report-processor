import { describe, expect, it } from 'vitest';
import { parseUploadMessage, UnknownMessageError } from '../src/index.ts';

const message = (object: object) => JSON.stringify({ Records: [{ s3: { object } }] });

describe('parseUploadMessage', () => {
  it.each(['uploads/r-1', 'uploads%2Fr-1'])('reads the report and version from %s', (key) => {
    expect(parseUploadMessage(message({ key, versionId: 'v1' }))).toEqual({ reportId: 'r-1', versionId: 'v1' });
  });

  it('recognises the test message of S3', () => {
    expect(parseUploadMessage('{"Service":"Amazon S3","Event":"s3:TestEvent"}')).toBeUndefined();
  });

  it.each([
    ['text', 'hello'],
    ['null', 'null'],
    ['an empty object', '{}'],
    ['another folder', message({ key: 'rejected/r-1', versionId: 'v1' })],
    ['no version', message({ key: 'uploads/r-1' })],
  ])('refuses %s', (_name, body) => {
    expect(() => parseUploadMessage(body)).toThrow(UnknownMessageError);
  });
});
