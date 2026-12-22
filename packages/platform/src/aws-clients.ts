import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';
import type { AwsConfig } from './config.ts';

export interface AwsClients {
  s3: S3Client;
  sqs: SQSClient;
  dynamo: DynamoDBClient;
}

// Credentials are not handled here: the SDK reads them from the environment locally
// and from the IAM role on AWS.
export function createAwsClients(config: AwsConfig): AwsClients {
  return {
    s3: createS3Client(config),
    sqs: new SQSClient(config),
    dynamo: new DynamoDBClient(config),
  };
}

export function createS3Client(config: AwsConfig): S3Client {
  // The emulator has one host name, so the bucket goes in the path and not in the domain.
  return new S3Client({ ...config, forcePathStyle: config.endpoint !== undefined });
}
