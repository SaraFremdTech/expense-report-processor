---
name: add-rejection-reason
description: Add or change a reason for rejecting a CSV row or failing a whole file, keeping the code, user message, tests, samples and DESIGN.md consistent. Use when a new kind of bad data must be handled, or when a rejection code or its message changes.
---

# Add a rejection reason

A reason appears in several places. Missing one of them leaves Finance with an unexplained row, so complete every step.

## 1. Decide whether it is needed

- Check the existing codes in `DESIGN.md` section 3.5. Reuse one if its message would already tell the user what to fix.
- Decide the level:
  - **Row:** other rows can still be read correctly.
  - **File:** nothing in the file can be trusted or read.
- If the change makes the system accept or reject data differently, it is a business rule. Confirm it with the developer first.

## 2. Make the change

1. Add the code to the list of reasons in `packages/core`, in `UPPER_SNAKE_CASE`. Name the problem, not the technical cause.
2. Write the user message. It says what is wrong and, where possible, how to fix it. It does not include the row's content.
3. Add the check to the validation code in `packages/core`. A row gets exactly one reason: the first that applies, in a fixed order.
4. Update the table or the file-failure list in `DESIGN.md` section 3.5.

## 3. Test it

- One example that triggers the reason, and a similar valid example that does not.
- The reported line number and original content are correct.
- `rowsRead = rowsAccepted + rowsRejected` still holds.
- For a row reason: the valid rows around it are still counted.
- For a file reason: the report fails at once and is not retried.
- Add an example to the messy sample file and to its list of expected rejections.

## 4. Check privacy

The code may be logged. The row, the value and the original error message may not.

## 5. Report

List the files changed, the test results, and any step that did not apply and why.
