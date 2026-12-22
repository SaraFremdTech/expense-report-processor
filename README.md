# Expense Report Processor

An internal tool for expense reports. Employees upload CSV files, a background worker processes them, and the web app shows the total in ILS, a breakdown by category, and every row that was left out and why.

The requirements, architecture and decisions are in [DESIGN.md](DESIGN.md).

**Current state:** the API and the worker work together: a file uploaded through the API is processed, also when a worker stops in the middle, and the API returns the result. The web app is not built yet; see the plan in [DESIGN.md, section 4](DESIGN.md#4-implementation-plan).

## Run it locally

You need Node.js 24 or later, and Docker. You do not need an AWS account or any token.

```
npm start
```

This builds and starts everything in Docker. The API is then at <http://localhost:3000>; open <http://localhost:3000/reports> to see the list of reports.

[Moto](https://github.com/getmoto/moto) stands in for S3, SQS and DynamoDB, on port 4566. It keeps everything in memory, so stopping it erases the data.

## Develop and test

```
npm ci
npm run local:up
npm run test:integration
```

## Commands

| Command | What it does |
|---|---|
| `npm start` | Builds and starts everything |
| `npm run local:up` | Starts only the local AWS environment, which is enough for the tests |
| `npm run local:down` | Stops everything and erases the data |
| `npm run typecheck` | Checks the types |
| `npm test` | Runs the unit tests; Docker is not needed |
| `npm run test:integration` | Runs the tests against the local AWS environment, which must be running |
| `npm run test:recovery` | Kills a worker in the middle of a file and checks that another one finishes the work. Takes more than a minute, and needs the same environment |

## If something fails

- **Port 4566 or 3000 is in use:** another program uses it. Port 4566 is common for AWS emulators. Stop that program and try again.
- **On Windows, every test fails with `reading 'config'`:** the terminal opened the folder with a lowercase drive letter. Run `cd C:\path\to\project` with a capital `C`.
