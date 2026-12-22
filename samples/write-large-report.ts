import { closeSync, openSync, writeSync } from 'node:fs';
import { generateLargeReport } from './large-report.ts';

const path = new URL('large-report.csv', import.meta.url);
const file = openSync(path, 'w');
const pieces = generateLargeReport(50 * 1024 * 1024);
let next = pieces.next();
while (!next.done) {
  writeSync(file, next.value);
  next = pieces.next();
}
closeSync(file);
console.log('Created samples/large-report.csv. Expected result:', next.value);
