# Expense Report Processor

An internal tool for expense reports. Employees upload CSV files, a background worker processes them, and the web app shows the total in ILS, a breakdown by category, and every row that was left out and why.

The requirements, architecture and decisions are in [DESIGN.md](DESIGN.md).

## Run it locally

You need Node.js 24 or later, and Docker. You do not need an AWS account or any token.

```
npm start
```

This builds and starts everything in Docker; the first time takes a few minutes. When it is ready, open <http://localhost:5173> and upload a file from the `samples` folder. `messy-report.csv` shows how rows with problems are handled.

[Moto](https://github.com/getmoto/moto) stands in for S3, SQS and DynamoDB, on port 4566. It keeps everything in memory, so stopping it erases the data.

## Develop and test

```
npm ci
npm run local:up
npm run test:integration
```

To work on the web app with automatic reloading, run `docker compose up --build api worker`, and in a second terminal `npm run dev --workspace @expenses/web`. It uses the same address, <http://localhost:5173>, so stop the `web` container first.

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
| `npm run test:large` | Sends a generated 50 MB report through the running system and checks the exact result. Needs `npm start` |
| `npm run sample:large` | Writes that report to `samples/large-report.csv`, to try it in the browser |

## If something fails

- **Port 5173, 4566 or 3000 is in use:** another program uses it. Port 4566 is common for AWS emulators. Stop that program and try again.
- **On Windows, every test fails with `reading 'config'`:** the terminal opened the folder with a lowercase drive letter. Run `cd C:\path\to\project` with a capital `C`.
