# Expense Report Processor: Design

Employees upload expense reports as CSV files. The system processes each file in the background, shows the total in ILS and a breakdown by category, and lists every row that was left out and why.

Status: in progress. Section 4 lists the steps; the README describes what works today.

**The design in five decisions**

1. The browser uploads directly to S3, so neither the API nor the worker receives uploads through the other.
2. S3 itself puts the "file arrived" message on SQS. No code of ours has to save a file *and* send a message, so a crash cannot leave an uploaded file unnoticed.
3. A separate worker reads the file as a stream, so memory use does not grow with file size.
4. Duplicate messages and restarts are expected. A result becomes visible only through one final, conditional DynamoDB update, so users never see a partial result.
5. We never guess what a messy row means. We accept it by a written rule, or reject it with a reason.

---

## 1. Requirements Analysis

### 1.1 What we were told and what it means

| ID | Source | What they said | Requirement |
|---|---|---|---|
| R1 | Finance | "upload the csv themselves and see what happened to it" | Self-service upload; every report has a visible status |
| R2 | Finance | "total in ILS and a breakdown by category" | Both shown per report; the categories always add up to the total |
| R3 | Finance | "can reach 50 MB … staring at a spinner" | Background processing, visible progress, and the user can leave the page |
| R4 | Finance | "a few bad rows must not block a report" | Errors are handled per row |
| R5 | Finance | "exactly what was left out and why" | Every rejected row is kept with its line number, original content and reason, and can be downloaded |
| R6 | Finance | "fixed rates for now … later from the treasury system" | Rates sit behind an interface; each report stores the rates it used |
| R7 | Platform | "deployable and scalable independently" | Separate API and worker applications, connected only by S3, SQS and DynamoDB |
| R8 | Platform | "S3, SQS and DynamoDB … runs locally" | Only these services; a local emulator; nothing but configuration changes for AWS |
| R9 | Support | "containers restart, messages arrive twice" | Safe retries and no double counting |
| R10 | Support | "a file that is not a csv at all" | A clear failure message, without pointless retries |
| R11 | Support | "answer without reading source code" | Each report has a plain-language history in the UI |
| R12 | Security | "I do not want them in logs" | No file content, employee names or file names in logs, including error logs |
| R13 | Exercise instructions | "no cloud account and no auth token … pin the image versions" | A local emulator that needs neither; every Docker image has a fixed version |

### 1.2 Tensions between the requirements

- **R5 and R12.** Finance needs the full content of rejected rows, while Security wants personal details kept out of logs. Row content is therefore stored in S3 and shown in the UI, but never logged.
- **R4 and correct totals.** Accepting more rows is only helpful if they are read correctly. A visible rejection is better than a wrong total that nobody notices.
- **R9 and R10.** A restart should be retried; a file that is not a CSV should not, because it will fail the same way each time. The design treats these as two kinds of failure.

### 1.3 Assumptions and open questions

**We have no sample CSV and no agreed schema.** Everything below, and the detailed rules in section 3.5, is a proposal awaiting approval and not a stated requirement. We build with these defaults so that work can continue, and keep them in one place in the code so that they are easy to change.

| Question | Proposed default | Who decides |
|---|---|---|
| Which columns exist? | `amount`, `currency` and `category` are required. `employee`, `date` and `description` are optional. | Finance |
| Which tools produce the files? | The separators and text encodings listed in section 3.5 | Finance |
| Does an invalid date exclude a row? | No, because no requested figure depends on the date | Finance |
| What about amounts with more than two decimal places? | The row is rejected as unclear | Finance |
| What if the category is blank? | The row is counted under "Uncategorized", so money does not disappear from the total | Finance |
| Are negative amounts valid? | Yes, as refunds or corrections | Finance |
| Are identical rows duplicates? | No. Two identical taxi rides are possible, so both count. | Finance |
| Can a file end with a "Total" row? | We do not detect one. If it has an amount and a currency, it is counted as an expense and **the total is too high**. | Finance, before real use |
| What if the same file is uploaded twice? | It becomes two separate reports | Finance |
| Who may see which report? | No login in this exercise, which uses invented data only. Production rules are in section 3.8. | Security, Finance |
| How long are files kept? | No automatic deletion locally; production needs a retention period | Security, Finance |

### 1.4 Out of scope

Login and permissions, editing rows in the UI, combining reports, a live treasury integration, and actual deployment to AWS.

---

## 2. Architecture Design

### 2.1 Components

```mermaid
flowchart LR
    B["Web app (React)"] -->|"1. create report"| A["API (Node.js)"]
    A -->|"2. short-lived upload permission"| B
    B -->|"3. upload file"| S[("S3")]
    S -->|"4. file arrived"| Q["SQS queue"]
    Q -->|"5. message"| W["Worker (Node.js)"]
    S -->|"6. read as a stream"| W
    W -->|"7. rejected rows"| S
    W -->|"8. status and result"| D[("DynamoDB")]
    A -->|"read status"| D
    B -->|"poll status"| A
    Q -->|"after 5 failed deliveries"| X["Dead-letter queue"]
    X --> H["Dead-letter handler (runs in the worker app)"]
    H -->|"mark as failed"| D
```

| Component | Responsibility | Scales with |
|---|---|---|
| Web app | Upload, status, results, rejected rows | Static files |
| API | Creates reports, grants upload permission, returns status | Number of users |
| Worker | Validates, converts, totals, records the outcome | Queue length |
| Dead-letter handler | Marks reports as failed when their message could not be processed. A second, independent loop in the worker application. | Rarely has work |
| S3 | Original files and rejected-row files | Managed |
| SQS and dead-letter queue | Holds work until a worker is free; isolates messages that keep failing | Managed |
| DynamoDB | One record per report: status, history, result | Managed |

### 2.2 Report states

```mermaid
stateDiagram-v2
    [*] --> AWAITING_UPLOAD: report created
    AWAITING_UPLOAD --> PROCESSING: worker claims it
    PROCESSING --> PROCESSING: retry after a crash
    PROCESSING --> COMPLETED: result saved
    PROCESSING --> FAILED: unusable file or retries exhausted
    AWAITING_UPLOAD --> FAILED: retries exhausted before a claim
```

- `COMPLETED` is final. If rows were left out, the UI says so next to the total: "Completed, 12 rows left out".
- `FAILED` is final and always has a reason. The user uploads again as a new report.
- "Queued" is not stored, because S3 does not update our database. While a report is `AWAITING_UPLOAD`, the API checks whether its file exists in S3 and shows "Waiting for file" or "Queued" accordingly.

### 2.3 What happens when things go wrong

| Event | Behaviour |
|---|---|
| **Upload is abandoned** | The report shows "Waiting for file"; after one hour, "Upload was not completed" |
| **Worker restarts mid-file** | The message is only deleted after the result is saved, so SQS delivers it again and processing starts from the beginning |
| **Worker is stopped on purpose**, for example by a new version | It stops reading, releases its claim and returns the message to the queue at once, so another worker starts without waiting |
| **Same message arrives after completion** | The worker sees a final state and deletes the message |
| **Same message arrives during processing** | The second worker cannot claim the report and postpones the message |
| **A slow worker returns after losing its claim** | Its save is refused, because it no longer owns the report |
| **File is not a usable CSV** | The report is marked `FAILED` immediately, without retries |
| **S3 or DynamoDB is temporarily unavailable** | The message is retried |
| **Processing keeps crashing** | After 5 deliveries SQS moves the message to the dead-letter queue, and the dead-letter handler marks the report `FAILED` |
| **A second file is uploaded with the same permission** | S3 versioning keeps both. The report records the version it processed, and later versions are ignored. |

**How claiming works.** To start, a worker does a conditional write to DynamoDB that succeeds only if the report is not final and nobody holds an active claim. The claim has a unique `attemptId` and expires after 60 seconds. The worker renews it, and the message's SQS visibility timeout, every 20 seconds. The final save requires the same `attemptId`. After a temporary problem, such as a lost connection, the worker releases its claim so that the retry does not have to wait for it to expire.

The renewal runs on a timer, and Node.js runs timers only when the code lets it. A fast file kept it busy without a pause, so in our first version the claim was never renewed. Reading now pauses briefly after every chunk, and a test checks it.

**How a result is published.** S3 and DynamoDB do not share a transaction, so we do not claim that both are saved together. The order of writes gives us consistency instead:

1. The worker writes the rejected rows to a file in S3 that belongs to this attempt only.
2. One conditional DynamoDB update saves the totals, the counts, the location of that file and the status `COMPLETED`.

Users see a result only after step 2. If step 2 fails, the file from step 1 is left unused: no report points to it, and a cleanup rule can delete it later. Each attempt calculates its totals from zero, so repeated processing cannot double an amount.

**How the dead-letter handler works.** For each message in the dead-letter queue it:

1. Reads the report ID from the message, and loads the report.
2. Deletes the message and stops, if the report already has a final state.
3. Postpones the message, if a worker holds an active claim.
4. Otherwise marks the report `FAILED` with the code `PROCESSING_FAILED` and adds an event to its history. The update is conditional, so a worker that claims the report at the same moment is not overwritten.
5. Deletes the message only after that update succeeds, so a crash of the handler itself is also safe.

A message that names no report cannot update anything. It is logged as a warning and deleted.

### 2.4 Alternatives considered

| Decision | Alternative | Why not |
|---|---|---|
| Browser uploads directly to S3 | Upload through the API | Simpler locally, but every 50 MB file would pass through the API, and common AWS entry points such as API Gateway limit requests to 10 MB |
| S3 sends the SQS message | API or browser reports that the upload finished | If that call is lost, the file is stored but never processed |
| Polling every 2 seconds | WebSockets | Instant updates are not needed here, and WebSockets add connection state to manage |
| Restart the file after a crash | Resume from a checkpoint | Much more complex, for a file we expect to take a few minutes at most |
| One worker reads one file as a stream | Split the file into chunks | Quoted fields can contain line breaks, so safe splitting is difficult, and 50 MB does not need it |

The cost of direct upload is a more involved local setup (CORS, and an S3 address that works both in the browser and inside Docker). We accept it because it keeps local and AWS behaviour the same.

---

## 3. Technical Design

### 3.1 Technology choices

| Area | Choice | Reason |
|---|---|---|
| Language | TypeScript throughout | The web app, API and worker share the same types. Node.js 24 runs it directly, so the API and worker need no build step. |
| Web | React with Vite | Small internal tool; no server rendering needed |
| API | Fastify | Built-in request validation and structured logging |
| CSV | `csv-parse`, one record at a time | It handles the quoting rules. We split the stream into records ourselves, so that one broken quotation mark costs one line (section 3.5). |
| AWS access | AWS SDK v3 | The same code runs locally and on AWS; only the endpoint changes |
| Local AWS | Moto server in Docker Compose, `motoserver/moto:5.2.7` | Needs no account and no token, and one container covers S3, SQS and DynamoDB (section 3.9) |
| Tests | Vitest | One tool for unit and integration tests |

All Docker images, including the Node.js base image, use an exact version and never `latest`, so the project runs the same way on every machine. npm dependencies are fixed by the committed lock file.

### 3.2 Folder structure

```
apps/
  web/        React app
  api/        HTTP API; does not import from worker
  worker/     queue consumer; does not import from api
packages/
  core/       business rules: parsing, money, rates, reasons (no AWS code)
  platform/   S3, SQS and DynamoDB access, configuration, safe logger
infra/        creates the local S3, SQS and DynamoDB resources
samples/      synthetic CSV files and a 50 MB generator
Dockerfile    one file with a separate image for each application
compose.yaml  runs everything locally
```

Each folder is added in the step that gives it content.

The business rules live in `core`, so they can be tested without Docker or AWS.

### 3.3 API

| Endpoint | Purpose |
|---|---|
| `POST /reports` | Takes a file name; returns the report ID and an upload permission valid for 15 minutes |
| `GET /reports` | Recent reports, newest first, in pages |
| `GET /reports/:id` | Status, progress, history, totals and rates used |
| `GET /reports/:id/rejected-rows` | The first 100 rejected rows, for display |
| `GET /reports/:id/rejected-rows/download` | Short-lived link to the full rejected-rows CSV |
| `GET /health` | Health check |

The API returns sentences and not internal codes, so that a user or a support person can read the answer directly. Its response types are in `apps/api/src/contract.ts`, and the web app imports them.

An unexpected error returns a general message. The details are not shown to the user, and the log contains only the kind of error and its place in the code.


The proposed size limit is 60 MB: 50 MB as described, plus some room. It is enforced twice:

- The upload permission is a presigned **POST** with a `content-length-range` condition, so S3 itself refuses a larger file. A presigned PUT has no equivalent range condition, which is why we do not use it.
- The worker checks the object's size before it starts reading.

The web app also checks it before the upload, only to save the user's time.

**The web app** has two pages: the home page, with the upload form and the list of reports, and one page per report. A report's address can be copied and sent to support. The app asks the API every 2 seconds and stops when the report is final. It uses no libraries besides React, because two pages do not need a router or a data library. In Docker, nginx serves the files and passes `/api` to the API, so the browser sees one address.

### 3.4 Stored data

**DynamoDB, table `reports`**, key `reportId`, with an index by creation time for the list page.

| Field | Content |
|---|---|
| `status`, `failureCode` | Current state and, for a failure, its reason |
| `fileName`, `createdAt` | For display and support; the file name is never logged |
| `attemptId`, `claimExpiresAt` | Current claim (section 2.3) |
| `sourceVersionId`, `rejectedRowsKey` | The exact file version processed, and the published rejected-rows file |
| `progress` | Percentage of the file read, updated at most every 2 seconds |
| `result` | Counts, `rejectedByReason`, `totalAgorot` and `categories`, saved together. Money is stored as text, because JSON numbers lose precision for very large values. |
| `rates` | The rates used and their source |
| `events` | History as a time and a code, such as `PROCESSING_RESTARTED`. The code is shown as a plain sentence, so the wording can change without changing stored data. |

A DynamoDB item is limited to 400 KB, so everything that can grow is bounded. Retries stop after 5 deliveries, so a normal history has fewer than 20 short events. Categories are limited to 500 names of up to 100 characters, roughly 125 KB in the worst case. With these limits, one item per report is enough, and one read returns everything the page needs. If a full audit history is required later, events should move to separate items.

**S3**

- `uploads/{reportId}`: the original file
- `rejected/{reportId}/{attemptId}.csv`: line number, reason and original content

Rejected rows go to S3 because a bad 50 MB file can contain far more of them than a DynamoDB item can hold. S3 keys contain only IDs, so a personal file name cannot leak through them.

### 3.5 Proposed processing rules

These rules are our proposal (section 1.3). What the stakeholders did require is that bad rows do not block a report, that every omission is explained, and that a file that is not a CSV is handled clearly.

**The whole file fails** when it is empty, is not text (for example an Excel file or PDF), exceeds the size limit, has no recognisable required columns, has two columns that could be the same required one, has more than 500 different categories, or contains no valid rows. The category limit is a technical safeguard, not a business rule: it protects the item size (section 3.4), and that many categories usually means the wrong column was read. Each case has its own code and explanation, such as: "This looks like an Excel file. Save it as CSV and upload it again."

**A single row is rejected** with one of these reasons:

| Code | Shown to the user |
|---|---|
| `MISSING_AMOUNT` | The amount is empty |
| `INVALID_AMOUNT` | The amount is not a number we can read with certainty |
| `MISSING_CURRENCY` | The currency is empty |
| `UNSUPPORTED_CURRENCY` | Only ILS, USD and EUR are supported |
| `CATEGORY_TOO_LONG` | The category name is longer than 100 characters |
| `MALFORMED_ROW` | The row's columns or quotation marks are broken |
| `UNREADABLE_TEXT` | The row contains characters that could not be decoded |

**Differences between tools that we accept**

- Comma, semicolon or tab between columns.
- UTF-8, UTF-16 or Windows-1255 (Hebrew) text.
- Headers in any order and any letter case. The header is the first line that is not blank. The accepted names are:
  - amount: `amount`, `sum`, `סכום`
  - currency: `currency`, `currency code`, `מטבע`
  - category: `category`, `expense category`, `expense type`, `קטגוריה`
- These currency forms: `ILS`, `NIS`, `₪`, `ש"ח`; `USD`, `$`; `EUR`, `€`.
- Thousands separators, as in `1,234.50`. `1234,50` is rejected, because the decimal separator is always a dot. An amount has at most 12 digits before the dot.
- Categories that differ only in letter case or spacing are combined. Categories with different names are not.

An invalid date does not reject a row, because no requested figure depends on the date.

The encoding is decided from the first 64 KB. Text that is not Unicode is read as Windows-1255, so accented letters from other old encodings may appear wrong in a category name. Amounts are not affected.

**Every record is accounted for:** `rowsRead = rowsAccepted + rowsRejected`. Blank lines, and rows that contain only separators, hold no data and are not counted as records.

**A broken quotation mark costs one line.** A quoted field may contain line breaks, so a parser that reads the whole file treats everything after a missing quotation mark as one field. In our test, `csv-parse` lost 200 valid rows this way. We therefore group lines into records first. If a group is not valid CSV, only its first line is rejected and reading continues from the next one. A record can have at most 100 lines or 64 KB.

**Measured speed.** On a development computer, the complete system in Docker processed a generated 50 MB file with about 750,000 rows in 10 seconds, with a worker limited to 256 MB of memory. A quarter of its rows contained quotation marks. These rows are slower, because only they need the full CSV parser: with quotation marks in every row, the rules alone took 35 to 40 seconds. The slowest case we tried, with a broken quotation mark in every third row, took about 100 seconds.

### 3.6 Money

- Calculations use whole numbers, never floating point, because `0.1 + 0.2` is not exactly `0.3` in floating point.
- Each row is converted and rounded to the nearest agora (halves away from zero), and then added. The categories therefore always add up exactly to the total. Rounding only the final total would differ slightly, but then the displayed figures might not add up.
- Amounts with more than two decimal places are rejected as unclear.
- Rates come from a `RateProvider`. Today it returns 1 USD = 3.70 ILS and 1 EUR = 4.00 ILS. A treasury version can replace it without changing the processing code.

### 3.7 Logging and privacy

- Logs are structured and accept **only a fixed list of fields**: report ID, attempt ID, status, reason code, counts and duration. Blocking known personal fields instead would miss any field we forgot.
- The logger checks each value as well as each field name, and events come from a fixed list. Free text is not possible, because a sentence such as "Could not read" followed by a row is how personal details leak.
- Raw error messages are not logged, because a CSV parser error can contain the row itself. We log the error type, code and location in the code.
- Request bodies and upload links are not logged.
- The rejected-rows CSV will be opened in Excel. Values that Excel could run as formulas are prefixed with an apostrophe.
- `samples/` contains invented data only.

### 3.8 Moving to AWS

The API and worker are separate container images that could run as two ECS services, with the worker scaling on queue length. The emulator address is removed from the configuration, and IAM roles replace the local credentials. The API gets no access to the queue, and the worker is not reachable over HTTP. The API's role needs `s3:ListBucket`: without it, S3 answers "access denied" instead of "not found" for a file that has not arrived yet.

**Required before real data is used:**

- Authentication, and authorization on every report endpoint. Employees see only their own reports; Finance and Support get wider access through roles that Security approves.
- Original files and rejected-row files stay in a private bucket. Download links are short-lived and issued only after a permission check.
- File names are treated as sensitive, because they often contain a person's name. They are shown only to users who may see the report.
- Encryption settings, a retention period, and an alarm on the dead-letter queue.

Without login, the local version is suitable for invented data only.

### 3.9 Local AWS emulator

**Alternatives.** Recent LocalStack images require an account and a token, so they do not meet R13, and staying on an old version would mean depending on one that no longer gets updates. Separate emulators for each service would mean more containers, and we would have to build the S3-to-SQS notification ourselves.

**What we checked.** Because the design depends on S3 notifying SQS, we tested `motoserver/moto:5.2.7` with the AWS SDK before choosing it:

| Behaviour | Result |
|---|---|
| Starts without an account or token | Works |
| Browser-style upload with a presigned POST, including CORS headers | Works |
| Upload to S3 creates an SQS message, only for the `uploads/` prefix, and includes the file version | Works |
| 50 MB upload, and reading it back as a stream | Works |
| Message goes to the dead-letter queue after 5 deliveries; visibility timeout can be extended | Works |
| Of five simultaneous claims on one report, exactly one succeeds | Works |
| S3 refuses a file above the permitted size | **Not enforced by Moto** |

**Differences from AWS that we must remember**

- **Upload size.** Locally, only the web app and the worker's own check stop a file that is too large. The S3 condition stays in the code, but has to be verified on real AWS.
- **Data is kept in memory.** Restarting the Moto container erases all files, messages and reports. Restarting the API or worker does not, so the restart tests remain valid. The resource setup can safely run again at any time.
- **Permissions.** Moto does not check IAM permissions in our setup, so the access rules in section 3.8 also have to be verified on AWS.

The emulator is known only to the configuration and `infra/`. Replacing it does not affect the application code.

---

## 4. Implementation Plan

Each step is a small commit or group of commits that leaves the project working.

| # | Step | Done when |
|---|---|---|
| 0 | This document | Reviewed and committed |
| 1 | AI working instructions (section 4.1) | `CLAUDE.md` and skills are in the repository |
| 2 | Project skeleton and local AWS with Moto | `docker compose up` works without an account, and a file placed in S3 produces an SQS message |
| 3 | `core`: money, rates, row rules, CSV reading | Unit tests pass without Docker |
| 4 | `platform`: report storage in DynamoDB, claims, safe logger. S3 access is added in steps 5 and 6, with the code that uses it. | Claim and logging tests pass |
| 5 | API | A report can be created and a file uploaded |
| 6 | Worker: normal flow | A sample file reaches `COMPLETED` with the right totals |
| 7 | Worker: duplicates, restarts, dead-letter queue | The failure tests in section 5 pass |
| 8 | Web app | The full flow works in the browser |
| 9 | 50 MB test, README, final review | A new developer can run the project from the README alone |

The business rules come first because mistakes there produce wrong totals. The UI comes late because it depends on a stable API. If time runs short, visual polish is cut before the failure handling in step 7.

### 4.1 Working with AI

AI assists with the implementation; the developer remains responsible for every decision and commit.

- **`CLAUDE.md`** holds the permanent project rules: this document is the source of truth, no personal data in logs, no floating-point money, no imports between API and worker, and tests with each change.
- **Our own skills** hold repeatable procedures: `add-rejection-reason` (code, message, test and documentation together) and `verify-requirements` (check a change against R1–R13).
- **Third-party skills** add general guidance for Node.js and React. They are copied at a fixed commit after review. Some of their advice conflicts with our requirements, for example logging full error objects, so `CLAUDE.md` states that the project rules take precedence and lists the known conflicts.
- **Working method:** one plan step at a time, review the diff, run the tests, then commit. If the implementation needs to differ from this document, the document is updated in the same commit.

---

## 5. Validation Plan

| Requirement | How we check it |
|---|---|
| R1 | Browser walkthrough: upload a file, watch its status, open the result |
| R2, R6 | Unit tests with hand-calculated totals; categories always equal the total; changing the rates does not change an old report |
| R3 | A generated 50 MB file is processed by a worker limited to 256 MB of memory. The UI stays responsive and progress is visible. Our own target is under two minutes; it is an estimate, not a requirement, and will be replaced by a measurement. |
| R4, R5 | A messy sample with a known list of expected rejections; line numbers, reasons and content must match exactly |
| R7 | Stop the worker: uploads still succeed and wait. Start it: they are processed. Run three workers together: results stay correct. |
| R8 | Start from a clean clone using only the README; code review confirms that no other AWS service is used |
| R9 | Send the same message twice, both during and after processing. Kill the worker mid-file. Upload a second file with the same permission. In every case there is one correct result. Force every attempt to crash: the dead-letter handler marks the report `FAILED`. |
| R10 | Upload an Excel file, a PDF, an empty file and a CSV without the required columns; each fails with its own clear message |
| R11 | Give a failed report to someone who does not know the code and ask them to explain what happened using only the UI |
| R12 | Put a unique marker in the employee name, file name and a broken row, run successful and failing flows, and check that it appears in no log |
| R13 | Run from a clean clone with no AWS credentials or tokens on the machine; check that no Docker image is unpinned or uses `latest` |

Unit tests cover the business rules. Integration tests run against the local emulator and cover claims, duplicates and restarts. The worker-kill test (`npm run test:recovery`) starts real worker processes, kills one in the middle of a file and waits for real timeouts, so it takes more than a minute and runs separately. The 50 MB test is also separate.
