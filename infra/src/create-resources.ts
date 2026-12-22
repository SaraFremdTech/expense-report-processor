import {
  CreateTableCommand,
  ResourceInUseException,
  waitUntilTableExists,
  type DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import {
  BucketAlreadyOwnedByYou,
  CreateBucketCommand,
  PutBucketCorsCommand,
  PutBucketNotificationConfigurationCommand,
  PutBucketVersioningCommand,
  PutPublicAccessBlockCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import {
  CreateQueueCommand,
  GetQueueAttributesCommand,
  SetQueueAttributesCommand,
  type SQSClient,
} from '@aws-sdk/client-sqs';
import { REPORTS_BY_CREATION_TIME, type AwsClients, type ResourceNames } from '@expenses/platform';

const UPLOADS_PREFIX = 'uploads/';
// The worker renews its claim every 20 seconds (DESIGN.md 2.3), so 60 allows two missed renewals.
const VISIBILITY_TIMEOUT_SECONDS = 60;
const MAX_DELIVERIES = 5;
const DEAD_LETTER_RETENTION_SECONDS = 14 * 24 * 60 * 60;

/** Creates everything the system needs. Safe to run again: existing resources are kept. */
export async function createResources(
  { s3, sqs, dynamo }: AwsClients,
  names: ResourceNames,
  webOrigin: string,
): Promise<void> {
  const queueArn = await createQueues(sqs, names);
  // The bucket comes after the queues, because its notification needs the queue to exist.
  await createBucket(s3, names.bucket, queueArn, webOrigin);
  await createReportsTable(dynamo, names.reportsTable);
}

async function createQueues(sqs: SQSClient, names: ResourceNames): Promise<string> {
  const deadLetterQueue = await createQueue(sqs, names.deadLetterQueue);
  await setAttributes(sqs, deadLetterQueue.url, {
    MessageRetentionPeriod: String(DEAD_LETTER_RETENTION_SECONDS),
  });

  const queue = await createQueue(sqs, names.queue);
  await setAttributes(sqs, queue.url, {
    VisibilityTimeout: String(VISIBILITY_TIMEOUT_SECONDS),
    RedrivePolicy: JSON.stringify({
      deadLetterTargetArn: deadLetterQueue.arn,
      maxReceiveCount: MAX_DELIVERIES,
    }),
    Policy: JSON.stringify(allowNotificationsFrom(names.bucket, queue.arn)),
  });
  return queue.arn;
}

async function createQueue(sqs: SQSClient, name: string): Promise<{ url: string; arn: string }> {
  // Attributes are set separately: creating an existing queue with different ones is an error.
  const { QueueUrl: url } = await sqs.send(new CreateQueueCommand({ QueueName: name }));
  const { Attributes } = await sqs.send(
    new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ['QueueArn'] }),
  );
  const arn = Attributes?.['QueueArn'];
  if (!url || !arn) {
    throw new Error(`Queue ${name} was created without a URL or ARN`);
  }
  return { url, arn };
}

async function setAttributes(sqs: SQSClient, url: string, attributes: Record<string, string>): Promise<void> {
  await sqs.send(new SetQueueAttributesCommand({ QueueUrl: url, Attributes: attributes }));
}

// Moto does not check this policy, but AWS refuses the S3 notification without it.
function allowNotificationsFrom(bucket: string, queueArn: string): object {
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Principal: { Service: 's3.amazonaws.com' },
        Action: 'sqs:SendMessage',
        Resource: queueArn,
        Condition: { ArnEquals: { 'aws:SourceArn': `arn:aws:s3:::${bucket}` } },
      },
    ],
  };
}

async function createBucket(s3: S3Client, bucket: string, queueArn: string, webOrigin: string): Promise<void> {
  await ignoreIfExists(BucketAlreadyOwnedByYou, () => s3.send(new CreateBucketCommand({ Bucket: bucket })));

  await s3.send(
    new PutPublicAccessBlockCommand({
      Bucket: bucket,
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    }),
  );
  await s3.send(
    new PutBucketVersioningCommand({ Bucket: bucket, VersioningConfiguration: { Status: 'Enabled' } }),
  );
  await s3.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [{ AllowedOrigins: [webOrigin], AllowedMethods: ['POST'], AllowedHeaders: ['*'] }],
      },
    }),
  );
  await s3.send(
    new PutBucketNotificationConfigurationCommand({
      Bucket: bucket,
      NotificationConfiguration: {
        QueueConfigurations: [
          {
            QueueArn: queueArn,
            Events: ['s3:ObjectCreated:*'],
            // Without the filter, the worker's own rejected-row files would start new work.
            Filter: { Key: { FilterRules: [{ Name: 'prefix', Value: UPLOADS_PREFIX }] } },
          },
        ],
      },
    }),
  );
}

async function createReportsTable(dynamo: DynamoDBClient, table: string): Promise<void> {
  await ignoreIfExists(ResourceInUseException, () =>
    dynamo.send(
      new CreateTableCommand({
        TableName: table,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'reportId', AttributeType: 'S' },
          { AttributeName: 'listKey', AttributeType: 'S' },
          { AttributeName: 'createdAt', AttributeType: 'S' },
        ],
        KeySchema: [{ AttributeName: 'reportId', KeyType: 'HASH' }],
        GlobalSecondaryIndexes: [
          {
            // Every report has the same listKey, so one query returns them in date order.
            // One partition is enough for the traffic of an internal tool.
            IndexName: REPORTS_BY_CREATION_TIME,
            KeySchema: [
              { AttributeName: 'listKey', KeyType: 'HASH' },
              { AttributeName: 'createdAt', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
      }),
    ),
  );
  await waitUntilTableExists({ client: dynamo, maxWaitTime: 30 }, { TableName: table });
}

async function ignoreIfExists(
  alreadyExists: new (...args: never[]) => Error,
  create: () => Promise<unknown>,
): Promise<void> {
  try {
    await create();
  } catch (error) {
    if (!(error instanceof alreadyExists)) throw error;
  }
}
