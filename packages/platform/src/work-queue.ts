import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  GetQueueUrlCommand,
  ReceiveMessageCommand,
  type SQSClient,
} from '@aws-sdk/client-sqs';

// A worker that is told to stop waits for the end of the poll, so it must be shorter than the
// time that a container gets to stop (stop_grace_period in compose.yaml).
const LONG_POLL_SECONDS = 5;

export interface QueueMessage {
  body: string;
  /** Identifies this delivery of the message. */
  receiptHandle: string;
}

export class WorkQueue {
  readonly #sqs: SQSClient;
  readonly #name: string;
  #url: string | undefined;

  constructor(sqs: SQSClient, name: string) {
    this.#sqs = sqs;
    this.#name = name;
  }

  /**
   * Waits a few seconds for a message. Others cannot see it until it is deleted or its time runs out.
   *
   * The wait cannot be cancelled, on purpose: the queue may already be handing a message to a
   * cancelled request, and that message would then be hidden from everyone for a minute.
   */
  async receive(): Promise<QueueMessage | undefined> {
    const { Messages: [message] = [] } = await this.#sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: await this.#getUrl(),
        MaxNumberOfMessages: 1,
        WaitTimeSeconds: LONG_POLL_SECONDS,
      }),
    );
    if (!message?.ReceiptHandle) return undefined;
    return { body: message.Body ?? '', receiptHandle: message.ReceiptHandle };
  }

  /** The work is done, and the message must not come back. */
  async delete({ receiptHandle }: QueueMessage): Promise<void> {
    await this.#sqs.send(new DeleteMessageCommand({ QueueUrl: await this.#getUrl(), ReceiptHandle: receiptHandle }));
  }

  /** Hides the message for this long from now. Zero returns it to the queue at once. */
  async hideFor({ receiptHandle }: QueueMessage, seconds: number): Promise<void> {
    await this.#sqs.send(
      new ChangeMessageVisibilityCommand({
        QueueUrl: await this.#getUrl(),
        ReceiptHandle: receiptHandle,
        VisibilityTimeout: seconds,
      }),
    );
  }

  async #getUrl(): Promise<string> {
    if (!this.#url) {
      const { QueueUrl } = await this.#sqs.send(new GetQueueUrlCommand({ QueueName: this.#name }));
      if (!QueueUrl) throw new Error('The queue has no address');
      this.#url = QueueUrl;
    }
    return this.#url;
  }
}
