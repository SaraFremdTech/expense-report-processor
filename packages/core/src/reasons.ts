/** Why a single row was left out. The report itself continues. */
export const REJECTION_MESSAGES = {
  MISSING_AMOUNT: 'The amount is empty.',
  INVALID_AMOUNT:
    'The amount is not a number we can read with certainty. Use a dot for decimals and at most two decimal places, for example 1,234.50.',
  MISSING_CURRENCY: 'The currency is empty.',
  UNSUPPORTED_CURRENCY: 'Only ILS, USD and EUR are supported.',
  CATEGORY_TOO_LONG: 'The category name is longer than 100 characters.',
  MALFORMED_ROW: "The row's columns or quotation marks are broken.",
  UNREADABLE_TEXT: 'The row contains characters that could not be read. Save the file as "CSV UTF-8".',
} as const;

export type RejectionCode = keyof typeof REJECTION_MESSAGES;

/** Why a whole report failed. Trying again with the same file cannot help. */
export const FAILURE_MESSAGES = {
  EMPTY_FILE: 'The file is empty.',
  EXCEL_FILE: 'This looks like an Excel file. Save it as CSV and upload it again.',
  NOT_TEXT: 'This is not a CSV file. Export the report as CSV and upload it again.',
  FILE_TOO_LARGE: 'The file is larger than the 60 MB limit. Split it and upload the parts separately.',
  MISSING_COLUMNS:
    'We could not find the required columns. The first row must contain the column names amount, currency and category.',
  AMBIGUOUS_COLUMNS:
    'More than one column could be the amount, currency or category. Keep one column of each and upload the file again.',
  TOO_MANY_CATEGORIES:
    'The file has more than 500 different categories. Check that the category column contains categories.',
  NO_VALID_ROWS: 'No row in the file could be counted.',
  PROCESSING_FAILED:
    'Something went wrong on our side, and the report was not processed after several attempts. Upload it again, or contact support.',
} as const;

export type FailureCode = keyof typeof FAILURE_MESSAGES;

/** Stops processing. It carries only a code, so it can be logged safely. */
export class FileFailure extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.name = 'FileFailure';
    this.code = code;
  }
}
