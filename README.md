# Expense Report Processor

An internal tool for expense reports. Employees upload CSV files, a background worker processes them, and the web app shows the total in ILS, a breakdown by category, and every row that was left out and why.

The requirements, architecture and decisions are in [DESIGN.md](DESIGN.md).

**Current state:** the local AWS environment, the business rules in `packages/core` (reading CSV files, checking rows, converting to ILS), and report storage and logging in `packages/platform`. The API, worker and web app are not built yet; see the plan in [DESIGN.md, section 4](DESIGN.md#4-implementation-plan).

## Run it locally

You need Node.js 24 or later, and Docker. You do not need an AWS account or any token.

```
npm ci
npm run local:up
```

`local:up` starts [Moto](https://github.com/getmoto/moto), a local stand-in for S3, SQS and DynamoDB, on port 4566, and creates the bucket, queues and table. Moto keeps everything in memory, so stopping it erases the data. Run `local:up` again to recreate the resources.

## Commands

| Command | What it does |
|---|---|
| `npm run local:up` | Starts the local AWS environment |
| `npm run local:down` | Stops it and erases its data |
| `npm run typecheck` | Checks the types |
| `npm test` | Runs the unit tests; Docker is not needed |
| `npm run test:integration` | Runs the tests against the local AWS environment, which must be running |

## If something fails

- **Port 4566 is in use:** another AWS emulator is probably running. Stop it and try again.
- **On Windows, every test fails with `reading 'config'`:** the terminal opened the folder with a lowercase drive letter. Run `cd C:\path\to\project` with a capital `C`.
