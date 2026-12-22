/**
 * The only logger in the project. It exists because uploaded files contain personal details,
 * which must never reach the logs (R12).
 *
 * It accepts a fixed list of events and fields, and checks every value. Free text is not
 * possible, because a sentence such as `Could not read ${row}` is how personal details leak.
 */
const EVENTS = [
  'started',
  'stopped',
  'report-created',
  'report-claimed',
  'report-busy',
  'report-not-needed',
  'report-not-found',
  'report-finished',
  'report-abandoned',
  'claim-lost',
  'renewal-failed',
  'will-retry',
  'message-ignored',
  'message-unreadable',
  'unexpected-error',
] as const;

export type LogEvent = (typeof EVENTS)[number];

const ID = /^[\w-]{1,64}$/;
const CODE = /^\w{1,64}$/;
const CODE_LOCATIONS = /^[\w.:-]{1,80}( < [\w.:-]{1,80}){0,4}$/;

const FIELDS = {
  reportId: matches(ID),
  attemptId: matches(ID),
  status: matches(CODE),
  reasonCode: matches(CODE),
  rowsRead: Number.isFinite,
  rowsAccepted: Number.isFinite,
  rowsRejected: Number.isFinite,
  durationMs: Number.isFinite,
  errorName: matches(CODE),
  errorCode: matches(CODE),
  errorAt: matches(CODE_LOCATIONS),
} satisfies Record<string, (value: unknown) => boolean>;

type NumberField = 'rowsRead' | 'rowsAccepted' | 'rowsRejected' | 'durationMs';
export type LogFields = {
  [Name in keyof typeof FIELDS]?: (Name extends NumberField ? number : string) | undefined;
};

export interface Logger {
  info(event: LogEvent, fields?: LogFields): void;
  warn(event: LogEvent, fields?: LogFields): void;
  /** Logs what kind of error it was and where, but not its message, which may contain a row. */
  error(event: LogEvent, error: unknown, fields?: LogFields): void;
}

export function createLogger(
  service: 'api' | 'worker',
  write: (line: string) => void = (line) => void process.stdout.write(line),
): Logger {
  const log = (level: string, event: LogEvent, fields: LogFields) => {
    const entry = {
      time: new Date().toISOString(),
      level,
      service,
      event: EVENTS.includes(event) ? event : '[removed]',
      ...onlySafe(fields),
    };
    write(`${JSON.stringify(entry)}\n`);
  };
  return {
    info: (event, fields = {}) => log('info', event, fields),
    warn: (event, fields = {}) => log('warn', event, fields),
    error: (event, error, fields = {}) => log('error', event, { ...fields, ...describeError(error) }),
  };
}

// TypeScript already refuses unknown fields, but it can be bypassed. This check cannot.
function onlySafe(fields: LogFields): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [name, isValid] of Object.entries(FIELDS)) {
    const value = fields[name as keyof LogFields];
    if (value !== undefined) safe[name] = isValid(value) ? value : '[removed]';
  }
  return safe;
}

function matches(pattern: RegExp): (value: unknown) => boolean {
  return (value) => typeof value === 'string' && pattern.test(value);
}

function describeError(error: unknown): LogFields {
  if (!(error instanceof Error)) return { errorName: 'NotAnError' };
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  return { errorName: error.name, errorCode: code, errorAt: findLocations(error) };
}

/** The innermost places in the code, as "file.ts:12 < caller.ts:34". */
function findLocations(error: Error): string | undefined {
  const { stack = '', message } = error;
  // The stack begins with the message, which must not be searched: it may contain anything.
  const messageAt = stack.indexOf(message);
  if (messageAt === -1) return undefined;

  const frames = stack.slice(messageAt + message.length).matchAll(/([\w.-]+\.[cm]?[jt]s):(\d+):\d+\)?$/gm);
  const locations = [...frames].slice(0, 5).map(([, file, line]) => `${file}:${line}`);
  return locations.length > 0 ? locations.join(' < ') : undefined;
}
