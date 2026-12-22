import { GetObjectCommand, HeadObjectCommand, NotFound, S3Client } from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MAX_FILE_BYTES } from '@expenses/core';
import type { AwsConfig } from './config.ts';
import { createS3Client } from './aws-clients.ts';
import { S3TextWriter } from './s3-text-writer.ts';

/** Only files under this prefix create a queue message. */
export const UPLOADS_PREFIX = 'uploads/';

const UPLOAD_PERMISSION_SECONDS = 15 * 60;
const DOWNLOAD_LINK_SECONDS = 60;

/** What the browser needs to send one file directly to S3: a form with these fields, and the file last. */
export interface UploadPermission {
  url: string;
  fields: Record<string, string>;
}

export interface UploadedFile {
  /** Must be destroyed if it is not read to the end, or the connection stays open. */
  content: Readable;
  bytes: number;
}

export class FileStore {
  readonly #s3: S3Client;
  readonly #publicS3: S3Client;
  readonly #bucket: string;

  /**
   * publicEndpoint is the address of S3 as the browser sees it. Inside Docker it differs from the
   * address that the containers use, and a signed link is only valid for the address it was signed for.
   * On AWS both are the same, and it is not needed.
   */
  constructor(config: AwsConfig, bucket: string, publicEndpoint?: string) {
    this.#s3 = createS3Client(config);
    this.#publicS3 = publicEndpoint ? createS3Client({ ...config, endpoint: publicEndpoint }) : this.#s3;
    this.#bucket = bucket;
  }

  /** Allows the upload of one report's file, and nothing else. S3 itself refuses a file that is too large. */
  async createUploadPermission(reportId: string): Promise<UploadPermission> {
    return createPresignedPost(this.#publicS3, {
      Bucket: this.#bucket,
      Key: uploadKey(reportId),
      Conditions: [['content-length-range', 0, MAX_FILE_BYTES]],
      Expires: UPLOAD_PERMISSION_SECONDS,
    });
  }

  async hasUpload(reportId: string): Promise<boolean> {
    try {
      await this.#s3.send(new HeadObjectCommand({ Bucket: this.#bucket, Key: uploadKey(reportId) }));
      return true;
    } catch (error) {
      if (error instanceof NotFound) return false;
      throw error;
    }
  }

  /** Opens exactly the version that the message announced, even if another file was uploaded since. */
  async openUpload(reportId: string, versionId: string): Promise<UploadedFile> {
    const { Body, ContentLength } = await this.#s3.send(
      new GetObjectCommand({ Bucket: this.#bucket, Key: uploadKey(reportId), VersionId: versionId }),
    );
    if (!Body || ContentLength === undefined) throw new Error('S3 returned a file without content');
    return { content: Body as Readable, bytes: ContentLength };
  }

  /** Each attempt writes its own file, so an interrupted attempt cannot damage the published one. */
  createRejectedRowsWriter(reportId: string, attemptId: string): S3TextWriter {
    return new S3TextWriter(this.#s3, this.#bucket, `rejected/${reportId}/${attemptId}.csv`);
  }

  async read(key: string): Promise<AsyncIterable<Uint8Array>> {
    const { Body } = await this.#s3.send(new GetObjectCommand({ Bucket: this.#bucket, Key: key }));
    if (!Body) throw new Error('S3 returned a file without content');
    return Body as AsyncIterable<Uint8Array>;
  }

  /** A link that works for one minute, enough for the browser to start the download. */
  async createDownloadLink(key: string, downloadName: string): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.#bucket,
      Key: key,
      ResponseContentDisposition: `attachment; filename="${downloadName}"`,
      ResponseContentType: 'text/csv; charset=utf-8',
    });
    return getSignedUrl(this.#publicS3, command, { expiresIn: DOWNLOAD_LINK_SECONDS });
  }
}

/** The key holds only the ID. A file name may contain a person's name. */
function uploadKey(reportId: string): string {
  return `${UPLOADS_PREFIX}${reportId}`;
}
