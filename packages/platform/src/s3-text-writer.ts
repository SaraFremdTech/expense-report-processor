import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import type { S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

/**
 * Writes a file to S3 piece by piece, because all rejected rows together may not fit in memory.
 * The file is created with the first piece, so a report without rejected rows has no file.
 */
export class S3TextWriter {
  readonly #s3: S3Client;
  readonly #bucket: string;
  readonly #key: string;
  #upload: { stream: PassThrough; done: Promise<unknown> } | undefined;

  constructor(s3: S3Client, bucket: string, key: string) {
    this.#s3 = s3;
    this.#bucket = bucket;
    this.#key = key;
  }

  get isEmpty(): boolean {
    return this.#upload === undefined;
  }

  /** Waits while S3 is slower than we are, so that the text does not pile up in memory. */
  async write(text: string): Promise<void> {
    this.#upload ??= this.#start();
    const { stream } = this.#upload;
    if (stream.errored) throw stream.errored;
    if (!stream.write(text)) await once(stream, 'drain');
  }

  /** Returns the key of the finished file, or undefined if nothing was written. */
  async finish(): Promise<string | undefined> {
    if (!this.#upload) return undefined;
    this.#upload.stream.end();
    await this.#upload.done;
    return this.#key;
  }

  /** Stops without creating the file. Does nothing after finish(). */
  cancel(): void {
    this.#upload?.stream.destroy();
  }

  #start() {
    const stream = new PassThrough();
    const upload = new Upload({
      client: this.#s3,
      queueSize: 1, // one part of 5 MB in memory at a time
      params: { Bucket: this.#bucket, Key: this.#key, Body: stream, ContentType: 'text/csv; charset=utf-8' },
    });
    const done = upload.done();
    // A failed upload must also stop write(), which would otherwise wait for it forever.
    // The error itself is not lost: write() and finish() both report it.
    done.catch((error: Error) => stream.destroy(error));
    stream.on('error', () => {});
    return { stream, done };
  }
}
