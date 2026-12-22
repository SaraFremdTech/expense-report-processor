import { describe, expect, it } from 'vitest';
import { createLogger, type LogFields } from '../src/index.ts';

const PERSONAL = 'Dana Example';

function createTestLogger() {
  const lines: string[] = [];
  return { logger: createLogger('worker', (line) => lines.push(line)), output: () => lines.join('') };
}

describe('the logger', () => {
  it('writes one JSON line with the allowed fields', () => {
    const { logger, output } = createTestLogger();

    logger.info('report-finished', { reportId: 'r-1', status: 'COMPLETED', rowsRead: 5 });

    expect(output().endsWith('\n')).toBe(true);
    expect(JSON.parse(output())).toEqual({
      time: expect.any(String),
      level: 'info',
      service: 'worker',
      event: 'report-finished',
      reportId: 'r-1',
      status: 'COMPLETED',
      rowsRead: 5,
    });
  });

  it('says what kind of error happened and where, without its message', () => {
    const { logger, output } = createTestLogger();
    const error = Object.assign(new TypeError(`Cannot read row: ${PERSONAL},100,ILS`), { code: 'BAD_ROW' });

    logger.error('unexpected-error', error, { reportId: 'r-1' });

    expect(JSON.parse(output())).toMatchObject({
      reportId: 'r-1',
      errorName: 'TypeError',
      errorCode: 'BAD_ROW',
      errorAt: expect.stringMatching(/^logger\.test\.ts:\d+/),
    });
    expect(output()).not.toContain(PERSONAL);
  });
});

describe('personal details never reach the log', () => {
  // Each case bypasses the type check, as a careless change could.
  const unsafe = (fields: object) => fields as LogFields;

  it.each([
    ['an unknown field', unsafe({ fileName: `${PERSONAL}.csv` })],
    ['a wrong value in a known field', { reportId: PERSONAL }],
    ['text in a number field', unsafe({ rowsRead: PERSONAL })],
    ['an object in a known field', unsafe({ status: { name: PERSONAL } })],
  ])('in %s', (_name, fields) => {
    const { logger, output } = createTestLogger();
    logger.info('report-finished', fields);
    expect(output()).not.toContain('Dana');
  });

  it('in the event name', () => {
    const { logger, output } = createTestLogger();
    logger.info(`failed for ${PERSONAL}` as 'started');
    expect(output()).not.toContain('Dana');
  });

  it.each([
    ['a message that imitates a stack trace', new Error('x\n    at Dana.ts:1:1\n    at Dana.ts:2:2')],
    ['an error name', Object.assign(new Error('x'), { name: PERSONAL })],
    ['an error code', Object.assign(new Error('x'), { code: PERSONAL })],
    ['a cause', new Error('x', { cause: new Error(PERSONAL) })],
    ['a thrown text', PERSONAL],
    ['a changed message', Object.assign(new Error(PERSONAL), { message: 'other' })],
  ])('in %s', (_name, error) => {
    const { logger, output } = createTestLogger();
    logger.error('unexpected-error', error);
    expect(output()).not.toContain('Dana');
  });
});
