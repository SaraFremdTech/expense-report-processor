import { setImmediate } from 'node:timers/promises';
import { TextDecoder } from 'node:util';
import { FileFailure } from './reasons.ts';

const SAMPLE_BYTES = 64 * 1024;
const EXCEL_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04], // .xlsx, which is a ZIP file
  [0xd0, 0xcf, 0x11, 0xe0], // .xls
];
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46];

/** Turns bytes into text, one chunk at a time. Fails if the file is empty or is not text. */
export async function* decodeText(source: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const start: Uint8Array[] = [];
  let startLength = 0;
  let decoder: TextDecoder | undefined;

  for await (const chunk of source) {
    // When data arrives faster than we process it, Node.js never gets to run its timers. The worker
    // depends on one to renew its claim, so give it a chance after every chunk.
    await setImmediate();
    if (decoder) {
      yield decoder.decode(chunk, { stream: true });
      continue;
    }
    // The first bytes are held back until there are enough to recognise the kind of file.
    start.push(chunk);
    startLength += chunk.length;
    if (startLength >= SAMPLE_BYTES) {
      const sample = Buffer.concat(start);
      decoder = chooseDecoder(sample);
      yield decoder.decode(sample, { stream: true });
    }
  }

  if (decoder) {
    yield decoder.decode();
  } else {
    const wholeFile = Buffer.concat(start);
    yield chooseDecoder(wholeFile).decode(wholeFile);
  }
}

function chooseDecoder(start: Uint8Array): TextDecoder {
  // Always the same number of bytes: chunk sizes vary, and must not change the outcome.
  const sample = start.subarray(0, SAMPLE_BYTES);
  if (sample.length === 0) throw new FileFailure('EMPTY_FILE');
  if (EXCEL_SIGNATURES.some((signature) => startsWith(sample, signature))) throw new FileFailure('EXCEL_FILE');
  if (startsWith(sample, PDF_SIGNATURE)) throw new FileFailure('NOT_TEXT');

  if (startsWith(sample, [0xff, 0xfe])) return new TextDecoder('utf-16le');
  if (startsWith(sample, [0xfe, 0xff])) return new TextDecoder('utf-16be');
  // Text in the remaining encodings never contains a zero byte; binary files nearly always do.
  if (sample.includes(0)) throw new FileFailure('NOT_TEXT');

  return new TextDecoder(isUtf8(sample) ? 'utf-8' : 'windows-1255');
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

function isUtf8(sample: Uint8Array): boolean {
  try {
    // "stream" accepts a character that is cut off at the end of the sample.
    new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: true });
    return true;
  } catch {
    return false;
  }
}
