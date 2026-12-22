// Sends a 50 MB report through the running system and compares the answer with the expected one.
import type { CreatedReport, ReportView } from '@expenses/api/contract';
import { setTimeout as delay } from 'node:timers/promises';
import { generateLargeReport } from './large-report.ts';

const API = 'http://localhost:3000';
const TIME_LIMIT_MS = 2 * 60 * 1000;

const pieces: string[] = [];
const generator = generateLargeReport(50 * 1024 * 1024);
let next = generator.next();
while (!next.done) {
  pieces.push(next.value);
  next = generator.next();
}
const expected = next.value;
const file = new Blob(pieces);

const created = await fetch(`${API}/reports`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ fileName: 'large-report.csv' }),
});
const { reportId, upload } = (await created.json()) as CreatedReport;
const form = new FormData();
for (const [name, value] of Object.entries(upload.fields)) form.append(name, value);
form.append('file', file);
const uploaded = await fetch(upload.url, { method: 'POST', body: form });
if (!uploaded.ok) throw new Error(`The upload failed with status ${uploaded.status}`);

const startedAt = Date.now();
const progressSeen = new Set<number>();
let slowestAnswerMs = 0;
let report: ReportView;
do {
  await delay(250);
  const askedAt = Date.now();
  report = (await (await fetch(`${API}/reports/${reportId}`)).json()) as ReportView;
  slowestAnswerMs = Math.max(slowestAnswerMs, Date.now() - askedAt);
  progressSeen.add(report.progress);
  if (Date.now() - startedAt > TIME_LIMIT_MS) throw new Error(`Not finished in time: ${report.state} ${report.progress}%`);
} while (report.state !== 'COMPLETED' && report.state !== 'FAILED');

const seconds = ((Date.now() - startedAt) / 1000).toFixed(0);
console.log(`${report.explanation} ${(file.size / 1024 / 1024).toFixed(0)} MB in ${seconds} seconds.`);
console.log(`Progress was updated ${progressSeen.size} times. The slowest answer of the API took ${slowestAnswerMs} ms.`);
for (const [name, value] of Object.entries(expected)) {
  const actual = report.result?.[name as keyof typeof expected];
  if (actual !== value) throw new Error(`${name} is ${actual}, but should be ${value}`);
}
console.log('The result is exactly as expected:', expected);
