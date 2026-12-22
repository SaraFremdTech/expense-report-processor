export type Currency = 'ILS' | 'USD' | 'EUR';

export interface ExchangeRates {
  /** How many ILS one unit is worth. Text, because a decimal such as 3.70 is not exact as a number. */
  ilsPerUnit: Record<Currency, string>;
  /** Where the rates came from, stored with the report so that an old total can be explained. */
  source: string;
}

/** The treasury system will be a second implementation of this interface. */
export interface RateProvider {
  getRates(): Promise<ExchangeRates>;
}

export class FixedRateProvider implements RateProvider {
  async getRates(): Promise<ExchangeRates> {
    return { ilsPerUnit: { ILS: '1', USD: '3.70', EUR: '4.00' }, source: 'fixed' };
  }
}
