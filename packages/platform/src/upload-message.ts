import { UPLOADS_PREFIX } from './file-store.ts';

export interface Upload {
  reportId: string;
  versionId: string;
}

/**
 * Reads the message that S3 sends when a file arrives. Returns undefined for the test message that
 * S3 sends when notifications are configured. Anything else that is unexpected is an error, so that
 * the message ends in the dead-letter queue, where it is noticed, and does not silently disappear.
 */
export function parseUploadMessage(body: string): Upload | undefined {
  const message = parseJson(body);
  if (message?.Event === 's3:TestEvent') return undefined;

  const { key: encodedKey, versionId } = message?.Records?.[0]?.s3?.object ?? {};
  if (typeof encodedKey !== 'string' || typeof versionId !== 'string') throw new UnknownMessageError();

  const key = decodeURIComponent(encodedKey);
  if (!key.startsWith(UPLOADS_PREFIX)) throw new UnknownMessageError();
  return { reportId: key.slice(UPLOADS_PREFIX.length), versionId };
}

export class UnknownMessageError extends Error {
  override name = 'UnknownMessageError';
}

interface S3Message {
  Event?: unknown;
  Records?: { s3?: { object?: { key?: unknown; versionId?: unknown } } }[];
}

function parseJson(body: string): S3Message | null {
  try {
    return JSON.parse(body);
  } catch {
    throw new UnknownMessageError();
  }
}
