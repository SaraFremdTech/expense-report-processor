import { createAwsClients, loadAwsConfig, loadResourceNames } from '@expenses/platform';
import { createResources } from './create-resources.ts';

const config = loadAwsConfig(process.env);
const names = loadResourceNames(process.env);
const webOrigin = process.env['WEB_ORIGIN'];

// This script is for the local emulator. Without an endpoint, the SDK would use a real AWS account.
if (!config.endpoint) {
  throw new Error('AWS_ENDPOINT_URL is not set. Refusing to create resources on a real AWS account.');
}
if (!webOrigin) {
  throw new Error('Missing environment variable: WEB_ORIGIN');
}

await createResources(createAwsClients(config), names, webOrigin);
console.log(`Local resources are ready: ${Object.values(names).join(', ')}`);
