import { describe, expect, it } from 'vitest';
import { loadAwsConfig, loadResourceNames } from '../src/index.ts';

describe('loadAwsConfig', () => {
  it('uses the emulator address when one is given', () => {
    const env = { AWS_REGION: 'us-east-1', AWS_ENDPOINT_URL: 'http://localhost:4566' };
    expect(loadAwsConfig(env)).toEqual({ region: 'us-east-1', endpoint: 'http://localhost:4566' });
  });

  it('has no endpoint on AWS, also when the variable is empty', () => {
    expect(loadAwsConfig({ AWS_REGION: 'us-east-1' })).toEqual({ region: 'us-east-1' });
    expect(loadAwsConfig({ AWS_REGION: 'us-east-1', AWS_ENDPOINT_URL: '' })).toEqual({ region: 'us-east-1' });
  });
});

describe('loadResourceNames', () => {
  const env = {
    REPORTS_BUCKET: 'bucket',
    REPORTS_QUEUE: 'queue',
    REPORTS_DEAD_LETTER_QUEUE: 'dead-letters',
    REPORTS_TABLE: 'table',
  };

  it('reads every name', () => {
    expect(loadResourceNames(env)).toEqual({
      bucket: 'bucket',
      queue: 'queue',
      deadLetterQueue: 'dead-letters',
      reportsTable: 'table',
    });
  });

  it.each(Object.keys(env))('names the missing variable %s', (name) => {
    expect(() => loadResourceNames({ ...env, [name]: ' ' })).toThrow(name);
  });
});
