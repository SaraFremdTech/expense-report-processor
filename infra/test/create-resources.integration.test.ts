import { randomUUID } from 'node:crypto';
import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import {
  DeleteMessageCommand,
  GetQueueAttributesCommand,
  GetQueueUrlCommand,
  ReceiveMessageCommand,
} from '@aws-sdk/client-sqs';
import { createAwsClients } from '@expenses/platform';
import { beforeAll, describe, expect, it } from 'vitest';
import { createResources } from '../src/create-resources.ts';

// Always the emulator: these tests must never depend on the developer's AWS settings.
process.env['AWS_ACCESS_KEY_ID'] = 'local';
process.env['AWS_SECRET_ACCESS_KEY'] = 'local';
const clients = createAwsClients({ region: 'us-east-1', endpoint: 'http://localhost:4566' });

// Own names for each run, so the tests do not touch the resources used for development.
const run = randomUUID().slice(0, 8);
const names = {
  bucket: `test-${run}`,
  queue: `test-${run}-queue`,
  deadLetterQueue: `test-${run}-dead-letter`,
  reportsTable: `test-${run}-reports`,
};
let queueUrl: string;

beforeAll(async () => {
  await createResources(clients, names, 'http://localhost:5173');
  const queue = await clients.sqs.send(new GetQueueUrlCommand({ QueueName: names.queue }));
  queueUrl = queue.QueueUrl ?? '';
  await receiveUploads(); // removes the test event that S3 sends when notifications are set up
});

describe('local AWS resources', () => {
  it('turns an uploaded file into one queue message that identifies the file version', async () => {
    const upload = await putObject('uploads/report-1');

    const uploads = await receiveUploads();

    expect(uploads).toEqual([{ key: 'uploads/report-1', versionId: upload.VersionId }]);
    expect(upload.VersionId).toBeTruthy();
  });

  it('does not create a message for a rejected-rows file', async () => {
    await putObject('rejected/report-1/attempt-1.csv');

    expect(await receiveUploads()).toEqual([]);
  });

  it('moves a message to the dead-letter queue after 5 deliveries', async () => {
    const { Attributes } = await clients.sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: queueUrl, AttributeNames: ['RedrivePolicy', 'VisibilityTimeout'] }),
    );

    const policy = JSON.parse(Attributes?.['RedrivePolicy'] ?? '{}');
    expect(Number(policy.maxReceiveCount)).toBe(5);
    expect(policy.deadLetterTargetArn).toContain(names.deadLetterQueue);
    expect(Attributes?.['VisibilityTimeout']).toBe('60');
  });

  it('can list reports by creation time', async () => {
    const { Table } = await clients.dynamo.send(new DescribeTableCommand({ TableName: names.reportsTable }));

    expect(Table?.GlobalSecondaryIndexes?.map((index) => index.IndexName)).toEqual(['by-creation-time']);
  });

  it('can be set up again without failing or duplicating notifications', async () => {
    await createResources(clients, names, 'http://localhost:5173');
    await receiveUploads();

    await putObject('uploads/report-2');

    expect(await receiveUploads()).toHaveLength(1);
  });
});

function putObject(key: string) {
  return clients.s3.send(new PutObjectCommand({ Bucket: names.bucket, Key: key, Body: 'amount,currency\n1,ILS\n' }));
}

/** Empties the queue and returns the uploads it announced. Other messages, such as S3's test event, are dropped. */
async function receiveUploads(): Promise<{ key: string; versionId: string }[]> {
  const uploads: { key: string; versionId: string }[] = [];
  while (true) {
    const { Messages = [] } = await clients.sqs.send(
      new ReceiveMessageCommand({ QueueUrl: queueUrl, MaxNumberOfMessages: 10, WaitTimeSeconds: 1 }),
    );
    if (Messages.length === 0) return uploads;

    for (const message of Messages) {
      for (const record of JSON.parse(message.Body ?? '{}').Records ?? []) {
        // S3 URL-encodes the key in its notifications.
        uploads.push({ key: decodeURIComponent(record.s3.object.key), versionId: record.s3.object.versionId });
      }
      await clients.sqs.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: message.ReceiptHandle }));
    }
  }
}
