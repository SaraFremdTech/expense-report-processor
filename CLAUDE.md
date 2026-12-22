# Expense Report Processor

Internal tool: employees upload expense CSV files, a background worker processes them, and the web app shows the total in ILS, a breakdown by category, and every row that was left out and why.

**`DESIGN.md` is the source of truth.** Read the sections relevant to a task before starting it. If the code needs to differ from the design, say so and explain why before writing it. Once agreed, update `DESIGN.md` in the same commit.

## Rules that must not be broken

Each rule protects a requirement (R-numbers are in `DESIGN.md` section 1.1).

- **No personal data in logs (R12).** Log only through the safe logger in `packages/platform`, which accepts a fixed list of fields. Never log row content, file names, employee names, request bodies, upload links or raw error messages. A CSV parser error can contain the row itself.
- **No floating-point money (R2).** Use whole numbers and the functions in `packages/core`. Round each row to the nearest agora, then add.
- **No silent omissions (R5).** Every record is either accepted or rejected with a reason. `rowsRead = rowsAccepted + rowsRejected` always holds.
- **Never guess the meaning of a value (R4, R5).** If no written rule covers it, reject the row. Do not add a new rule for accepting data without asking.
- **API and worker stay separate (R7).** `apps/api` and `apps/worker` never import from each other or call each other. They share code only through `packages/`.
- **Any message can arrive twice, and any process can stop at any line (R9).** Publish a result only through the final conditional DynamoDB update. Delete an SQS message only after its outcome is saved.
- **Never load a whole file into memory (R3).** Uploaded files are always read as streams.
- **Only S3, SQS and DynamoDB (R8).** Do not introduce other AWS services.
- **No accounts, no tokens, no `latest` (R13).** Every Docker image has an exact version.

## Where code belongs

| Location | Contains | Must not contain |
|---|---|---|
| `packages/core` | Business rules: parsing, money, rates, reasons | AWS, network or logging code |
| `packages/platform` | S3, SQS and DynamoDB access, configuration, safe logger | Business rules |
| `apps/api`, `apps/worker` | Connecting the two packages | Business rules |
| `apps/web` | User interface | Calculations of totals; it displays what the API returns |

## Way of working

1. Work on one step of the implementation plan (`DESIGN.md` section 4) at a time. Do not start the next one unasked.
2. For a step that touches several files, present a short plan first.
3. Write tests together with the code. Test the failure cases, not only the normal flow.
4. Run the relevant tests and report the real result, including anything that failed or was not checked.
5. Leave committing to the developer unless asked. Use small commits with prefixes such as `feat:`, `fix:`, `test:`, `docs:` and `chore:`.

Ask before adding a dependency, changing a stored data format, or deciding an open question from `DESIGN.md` section 1.3.

## Skills

| Skill | Use it for |
|---|---|
| `add-rejection-reason` | Adding or changing a rejection reason (ours) |
| `verify-requirements` | Checking work against R1–R13 (ours) |
| `node` | Node.js code in `apps/worker`, `apps/api` and `packages/` |
| `vercel-react-best-practices` | React code in `apps/web` |

The last two are general third-party guidance (`.claude/skills/THIRD_PARTY.md`). **This file and `DESIGN.md` always take precedence over them.** Known conflicts:

- **Logging.** The `node` skill shows logging of error objects and email addresses. That breaks R12. Use only the safe logger.
- **CSV.** The `node` streaming example splits text on line breaks and commas, which breaks quoted fields. Read CSV only through `packages/core`, which groups lines into records and uses `csv-parse` for quoted ones. The backpressure advice still applies.
- **Tests.** The `node` skill uses `node:test`. This project uses Vitest.
- **React.** That skill is about performance, and partly about Next.js. For our small Vite app, use mainly the `rerender-` and `client-` rules and `async-parallel`. Ignore the `server-` rules and anything that needs `next/*`. What it does not cover is in "Web app rules" below.
- **Dependencies.** Libraries they suggest, such as caches or SWR, still need approval first.

## Web app rules

- Every view that loads data has a loading, an error and an empty state. An error says what the user can do next.
- Status polling stops when the report is `COMPLETED` or `FAILED`, and when the user leaves the page.
- Everything works with the keyboard, and form fields have labels.
- Status is never shown by colour alone; there is always text.

## Conventions

- TypeScript in strict mode; no `any`.
- Text shown to users is plain language, with no internal terms such as "DLQ" or "claim".
- Test files and `samples/` contain invented data only.
- Comments explain why, not what.

## Commands

- `npm ci` installs. `npm start` runs everything in Docker, and `npm run local:up` only the local AWS environment.
- `npm run typecheck` and `npm test` need no Docker. Run both after every change.
- `npm run test:integration` needs the local AWS environment. Run it after changes to `infra`, `packages/platform`, the API or the worker.
- `npm run test:recovery` kills a real worker and takes more than a minute. Run it after changes to claims, the heartbeat or the queue.
- Node.js runs the TypeScript files directly, without a build. Imports therefore use the `.ts` extension, and `enum` is not available.
- Install dependencies with an exact version.
