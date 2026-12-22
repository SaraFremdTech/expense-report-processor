---
name: verify-requirements
description: Check the current changes, or the whole project, against requirements R1-R13 in DESIGN.md and report evidence and gaps. Use before committing a plan step, before submission, or when asked whether the work meets the requirements.
---

# Verify requirements

Report only. Do not fix anything during this check, so that the developer sees the findings first.

## 1. Set the scope

- By default, check the uncommitted changes (`git status` and `git diff`, including new files). If there are none, check the latest commit.
- If asked about the whole project, check everything.
- Read `DESIGN.md` sections 1.1 (requirements), 4 (plan) and 5 (how each requirement is validated).

## 2. Find evidence

For each requirement the scope affects, find the code **and** the test that support it. Run the relevant tests. A comment, a name or a statement in the design is not evidence.

Pay special attention to the mistakes that are easy to miss:

| Requirement | Look for |
|---|---|
| R2 | Floating-point arithmetic on amounts; totals calculated in more than one place |
| R3 | A whole file read into memory |
| R5 | A row skipped without a reason; an empty `catch` |
| R7 | An import between `apps/api` and `apps/worker` |
| R9 | A message deleted before its outcome is saved; an unconditional write of a final status |
| R12 | `console.log`; a logged error object or message; a file name in a log or S3 key |
| R13 | An image without an exact version; a required account or token |

## 3. Report

One row for each requirement in scope:

| Requirement | Status | Evidence or gap |
|---|---|---|

Use exactly these statuses:

- **Met:** code exists, and a test or a described manual check passed during this verification.
- **Not proven:** code exists, but nothing was run that proves it.
- **Gap:** missing or incorrect. Give the file and line.
- **Not yet planned:** belongs to a later step of the plan. Name the step.

End with the most important gap to fix first, and list anything that could not be checked. Do not mark a requirement as met because it probably works.
