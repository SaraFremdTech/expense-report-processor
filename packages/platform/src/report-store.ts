import { ConditionalCheckFailedException, type DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  isFinal,
  toStoredSummary,
  type EventCode,
  type ExchangeRates,
  type ProcessingResult,
  type Report,
  type ReportEvent,
} from '@expenses/core';

/** The index and its fixed key, which put all reports in one list ordered by creation time. */
export const REPORTS_BY_CREATION_TIME = 'by-creation-time';
const LIST_KEY = 'REPORT';

/** How long a worker owns a report without renewing its claim. */
export const CLAIM_DURATION_MS = 60_000;

/** Proof that a worker owns a report. Every write during processing requires it. */
export interface Claim {
  reportId: string;
  attemptId: string;
}

export type ClaimResult =
  | { outcome: 'claimed'; claim: Claim }
  /** Another worker is processing it now. */
  | { outcome: 'busy'; retryAfterMs: number }
  /** Nothing is left to do: the report is final, or another version of the file is being used. */
  | { outcome: 'not-needed' }
  | { outcome: 'not-found' };

export type AbandonResult = Exclude<ClaimResult, { outcome: 'claimed' }> | { outcome: 'failed' };

export interface FinishedWork {
  result: ProcessingResult;
  rates: ExchangeRates;
  rejectedRowsKey?: string;
}

export interface ReportPage {
  reports: Report[];
  /** Pass it to list() to get the next page. Absent on the last page. */
  nextCursor?: string;
}

export class InvalidCursorError extends Error {
  override name = 'InvalidCursorError';
}

/** A report as stored, with the fields that only the claim uses. */
interface StoredReport extends Report {
  listKey: string;
  attemptId?: string;
  claimExpiresAt?: number;
}

const NOT_FINAL = '#status IN (:awaiting, :processing)';
const NO_ACTIVE_CLAIM = '(attribute_not_exists(claimExpiresAt) OR claimExpiresAt <= :now)';
const NOT_FINAL_VALUES = { ':awaiting': 'AWAITING_UPLOAD', ':processing': 'PROCESSING' };

export class ReportStore {
  readonly #dynamo: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => number;

  constructor(dynamo: DynamoDBClient, table: string, now: () => number = Date.now) {
    this.#dynamo = DynamoDBDocumentClient.from(dynamo, { marshallOptions: { removeUndefinedValues: true } });
    this.#table = table;
    this.#now = now;
  }

  async create(reportId: string, fileName: string): Promise<Report> {
    const event = this.#event('CREATED');
    const report: Report = {
      reportId,
      fileName,
      createdAt: event.at,
      status: 'AWAITING_UPLOAD',
      progress: 0,
      events: [event],
    };
    await this.#dynamo.send(
      new PutCommand({
        TableName: this.#table,
        Item: { ...report, listKey: LIST_KEY } satisfies StoredReport,
        ConditionExpression: 'attribute_not_exists(reportId)',
      }),
    );
    return report;
  }

  async get(reportId: string): Promise<Report | undefined> {
    const stored = await this.#getStored(reportId);
    return stored && toReport(stored);
  }

  /** Newest first. A new report may take a moment to appear, because an index is updated with a delay. */
  async list(limit: number, cursor?: string): Promise<ReportPage> {
    const { Items = [], LastEvaluatedKey: last } = await this.#dynamo.send(
      new QueryCommand({
        TableName: this.#table,
        IndexName: REPORTS_BY_CREATION_TIME,
        KeyConditionExpression: 'listKey = :listKey',
        ExpressionAttributeValues: { ':listKey': LIST_KEY },
        ScanIndexForward: false,
        Limit: limit,
        ExclusiveStartKey: cursor === undefined ? undefined : parseCursor(cursor),
      }),
    );
    const reports = (Items as StoredReport[]).map(toReport);
    return last ? { reports, nextCursor: `${last['createdAt']}_${last['reportId']}` } : { reports };
  }

  /**
   * Tries to become the only worker that processes the report.
   *
   * The conditions and the write are one DynamoDB operation, so of several workers that try at
   * the same moment exactly one succeeds.
   */
  async claim(reportId: string, sourceVersionId: string, attemptId: string): Promise<ClaimResult> {
    const before = await this.#getStored(reportId);
    const refusal = this.#whyNotAvailable(before, sourceVersionId);
    if (refusal) return refusal;

    const isRestart = before?.status === 'PROCESSING';
    const isClaimed = await this.#update(reportId, {
      set: { attemptId, claimExpiresAt: this.#now() + CLAIM_DURATION_MS, sourceVersionId, status: 'PROCESSING', progress: 0 },
      event: isRestart ? 'PROCESSING_RESTARTED' : 'PROCESSING_STARTED',
      condition: `${NOT_FINAL} AND ${NO_ACTIVE_CLAIM} AND (attribute_not_exists(sourceVersionId) OR sourceVersionId = :version)`,
      conditionValues: { ...NOT_FINAL_VALUES, ':now': this.#now(), ':version': sourceVersionId },
    });
    if (isClaimed) return { outcome: 'claimed', claim: { reportId, attemptId } };

    // Another worker was faster between the read and the write.
    const after = await this.#getStored(reportId);
    return this.#whyNotAvailable(after, sourceVersionId) ?? { outcome: 'busy', retryAfterMs: 1000 };
  }

  /** Keeps the claim and records progress. False means that the claim was lost and the work must stop. */
  async renew(claim: Claim, progress: number): Promise<boolean> {
    return this.#updateOwned(claim, { progress, claimExpiresAt: this.#now() + CLAIM_DURATION_MS });
  }

  /** Gives the report up after a temporary problem, so that a retry does not wait for the claim to expire. */
  async release(claim: Claim): Promise<boolean> {
    return this.#updateOwned(claim, { claimExpiresAt: 0 });
  }

  /**
   * Publishes the outcome. This single write is the only way a result becomes visible.
   * False means that the claim was lost, and that nothing was saved.
   */
  async finish(claim: Claim, { result, rates, rejectedRowsKey }: FinishedWork): Promise<boolean> {
    return this.#updateOwned(
      claim,
      {
        status: result.status,
        progress: 100,
        result: toStoredSummary(result.summary),
        rates,
        ...(rejectedRowsKey !== undefined && { rejectedRowsKey }),
        ...(result.status === 'FAILED' && { failureCode: result.code }),
      },
      result.status,
    );
  }

  /** Marks a report as failed after its message was given up. Does not touch a report that a worker is processing. */
  async failAbandoned(reportId: string): Promise<AbandonResult> {
    const isFailed = await this.#update(reportId, {
      set: { status: 'FAILED', failureCode: 'PROCESSING_FAILED' },
      event: 'FAILED',
      condition: `${NOT_FINAL} AND ${NO_ACTIVE_CLAIM}`,
      conditionValues: { ...NOT_FINAL_VALUES, ':now': this.#now() },
    });
    if (isFailed) return { outcome: 'failed' };

    const report = await this.#getStored(reportId);
    return this.#whyNotAvailable(report) ?? { outcome: 'busy', retryAfterMs: 1000 };
  }

  #whyNotAvailable(
    report: StoredReport | undefined,
    sourceVersionId?: string,
  ): Exclude<ClaimResult, { outcome: 'claimed' }> | undefined {
    if (!report) return { outcome: 'not-found' };
    if (isFinal(report.status)) return { outcome: 'not-needed' };
    if (sourceVersionId && report.sourceVersionId && report.sourceVersionId !== sourceVersionId) {
      return { outcome: 'not-needed' };
    }
    const retryAfterMs = (report.claimExpiresAt ?? 0) - this.#now();
    return retryAfterMs > 0 ? { outcome: 'busy', retryAfterMs } : undefined;
  }

  async #getStored(reportId: string): Promise<StoredReport | undefined> {
    const { Item } = await this.#dynamo.send(
      new GetCommand({ TableName: this.#table, Key: { reportId }, ConsistentRead: true }),
    );
    return Item as StoredReport | undefined;
  }

  #updateOwned(claim: Claim, set: Partial<StoredReport>, event?: EventCode): Promise<boolean> {
    return this.#update(claim.reportId, {
      set,
      ...(event && { event }),
      condition: 'attemptId = :owner AND #status = :processing',
      conditionValues: { ':owner': claim.attemptId, ':processing': 'PROCESSING' },
    });
  }

  /** Returns false if the condition did not hold. */
  async #update(
    reportId: string,
    update: {
      set: Partial<StoredReport>;
      event?: EventCode;
      condition: string;
      conditionValues: Record<string, unknown>;
    },
  ): Promise<boolean> {
    const fields = Object.entries(update.set);
    const assignments = fields.map(([name]) => `#${name} = :set_${name}`);
    const values: Record<string, unknown> = { ...update.conditionValues };
    for (const [name, value] of fields) values[`:set_${name}`] = value;
    if (update.event) {
      assignments.push('events = list_append(events, :event)');
      values[':event'] = [this.#event(update.event)];
    }

    try {
      await this.#dynamo.send(
        new UpdateCommand({
          TableName: this.#table,
          Key: { reportId },
          UpdateExpression: `SET ${assignments.join(', ')}`,
          ConditionExpression: update.condition,
          // Names such as "status" are reserved words in DynamoDB, so all of them get a placeholder.
          ExpressionAttributeNames: {
            '#status': 'status',
            ...Object.fromEntries(fields.map(([name]) => [`#${name}`, name])),
          },
          ExpressionAttributeValues: values,
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }

  #event(code: EventCode): ReportEvent {
    return { at: new Date(this.#now()).toISOString(), code };
  }
}

function toReport({ listKey, attemptId, claimExpiresAt, ...report }: StoredReport): Report {
  return report;
}

function parseCursor(cursor: string) {
  const [, createdAt, reportId] = /^([\d:.TZ-]{1,40})_([\w-]{1,64})$/.exec(cursor) ?? [];
  if (!createdAt || !reportId) throw new InvalidCursorError('The cursor is not valid');
  return { listKey: LIST_KEY, createdAt, reportId };
}
