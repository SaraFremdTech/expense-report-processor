import { describe, expect, it } from 'vitest';
import { createConverter, parseAmount } from '../src/money.ts';
import { FixedRateProvider } from '../src/index.ts';

describe('parseAmount', () => {
  it.each([
    ['0', 0n],
    ['12', 1200n],
    ['12.5', 1250n],
    ['12.05', 1205n],
    ['-12.50', -1250n],
    ['-0.05', -5n],
    ['1,234.50', 123450n],
    ['1,234,567', 123456700n],
    ['999999999999.99', 99999999999999n],
  ])('reads %s', (text, cents) => {
    expect(parseAmount(text)).toBe(cents);
  });

  it.each(['1234,50', '12,34', '1.234,50', '1,2345', '12.345', '.5', '5.', '$12', '(12)', '+5', '1 200', '1e3', 'abc', '--5', '1000000000000'])(
    'does not guess the meaning of %s',
    (text) => {
      expect(parseAmount(text)).toBeUndefined();
    },
  );
});

describe('createConverter', () => {
  it('uses the fixed rates', async () => {
    const toAgorot = createConverter(await new FixedRateProvider().getRates());

    expect(toAgorot(10000n, 'USD')).toBe(37000n);
    expect(toAgorot(10000n, 'EUR')).toBe(40000n);
    expect(toAgorot(10000n, 'ILS')).toBe(10000n);
  });

  it('rounds to the nearest agora, with halves away from zero', async () => {
    const toAgorot = createConverter(await new FixedRateProvider().getRates());

    expect(toAgorot(2n, 'USD')).toBe(7n); // 7.4
    expect(toAgorot(5n, 'USD')).toBe(19n); // 18.5
    expect(toAgorot(-5n, 'USD')).toBe(-19n); // -18.5
    expect(toAgorot(3n, 'USD')).toBe(11n); // 11.1
  });

  it.each(['0', '-1', '', 'abc', '3,70'])('refuses the rate "%s"', (rate) => {
    expect(() => createConverter({ ilsPerUnit: { ILS: '1', USD: rate, EUR: '4' }, source: 'test' })).toThrow();
  });
});
