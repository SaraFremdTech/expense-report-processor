export type Environment = Record<string, string | undefined>;

export interface AwsConfig {
  region: string;
  /** Set only for the local emulator. On AWS it is absent and the SDK finds the real services. */
  endpoint?: string;
}

export interface ResourceNames {
  bucket: string;
  queue: string;
  deadLetterQueue: string;
  reportsTable: string;
}

export function loadAwsConfig(env: Environment): AwsConfig {
  const region = requireVariable(env, 'AWS_REGION');
  const endpoint = env['AWS_ENDPOINT_URL'];
  return endpoint ? { region, endpoint } : { region };
}

export function loadResourceNames(env: Environment): ResourceNames {
  return {
    bucket: requireVariable(env, 'REPORTS_BUCKET'),
    queue: requireVariable(env, 'REPORTS_QUEUE'),
    deadLetterQueue: requireVariable(env, 'REPORTS_DEAD_LETTER_QUEUE'),
    reportsTable: requireVariable(env, 'REPORTS_TABLE'),
  };
}

// Fail at startup with the variable's name, not later with an unclear AWS error.
export function requireVariable(env: Environment, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return value;
}
