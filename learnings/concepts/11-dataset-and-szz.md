# 11. Dataset and SZZ (F13, in progress)

**Summary:** To teach a model which changes are risky, we need old commits labelled "later caused a bug" or "no bug traced". The **SZZ** method finds these labels from Git history.

## Real-life analogy

A detective works backwards. The leak was repaired on Friday (**the fix**). Which pipe was replaced? Who installed it, and when (**the inducing commit**)? The visit of that installer gets the label "caused a problem".

## Diagram

```mermaid
flowchart LR
    F["1. Find a fix commit<br/>'fix: wrong total'"] --> L["2. Take the lines<br/>it removed or changed"]
    L --> B["3. git blame:<br/>who wrote them?"]
    B --> I["4. That commit<br/>gets label 1"]
```

## Example

```text
Monday  commit A   adds      total = price + quantity      (the bug)
Friday  commit B   "fix: wrong total"
                   changes   price + quantity  ->  price * quantity
```

`git blame` on the line that B changed points to A. So **A gets label 1**. B is only the clue.

## Rules that keep the labels fair

| Rule | Why |
| --- | --- |
| Ignore comments, blank lines and formatting | They cause no bugs |
| Skip commits younger than 180 days | Their bugs may not have been found yet |
| Skip merges and commits with more than 50 supported files | Too noisy |
| Use only what was known before the commit as features | Otherwise the model sees the future, which is called **data leakage** |

Data leakage is like studying with the answer sheet: great marks in practice, poor ones in the real exam.

## Labels are estimates

- `1`: a later fix was traced to this commit.
- `0`: **no fix was traced** to it. This does not prove that it has no bug.

## Progress and what comes next

The labelling code is done (T1 to T9). Task T10, the real run with a hand check by a developer, is open. Then:

```mermaid
flowchart LR
    L["Labels<br/>F13"] --> J["Training data"]
    X["25 features<br/>F12"] --> J
    J --> M["Model A, B, C<br/>F14"] --> P["Prediction<br/>F15"]
```

**Where in the code:** `services/intelligence/src/cs_intelligence/dataset/`. This part is Python; the engine is TypeScript.

**Check yourself:** A fix only adds new lines. Which commit gets the blame? <details><summary>Answer</summary>None. There is no old line to trace. This is a known weakness of SZZ, and we count such fixes.</details>
