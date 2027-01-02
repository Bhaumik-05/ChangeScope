# 6. Change detection (F06)

**Summary:** F06 compares the entities of the old and the new version and says which were **added**, **modified** or **deleted**, and what kind of change it was.

## Real-life analogy

"Spot the difference" between two photos of the same room. You do not say "pixel 4,021 changed". You say "the lamp is gone and the chair moved". `git diff` shows lines; F06 names the **things** that changed.

## Diagram

```mermaid
flowchart TD
    E["One entity"] --> Q{"In which version?"}
    Q -->|"Only head"| A["Added"]
    Q -->|"Only base"| D["Deleted"]
    Q -->|"Both"| H{"Same content hash?"}
    H -->|"No"| M["Modified"]
    H -->|"Yes"| S["Usually unchanged"]
```

"Usually", because a few other things count too, such as adding `export` or renaming the file.

## git diff and F06 compared

| Edit | `git diff` | F06 |
| --- | --- | --- |
| Reformat the file | Many lines | Nothing |
| Move a function lower in the file | Lines removed and added | Nothing |
| Move a function to another file | Lines removed and added | One deleted, one added |
| Edit one function of ten | A few lines | That one function |

## What kind of change?

Some of the **detail kinds**:

| Detail | Meaning |
| --- | --- |
| `body` | The inside of a function changed |
| `signature` | Parameters or return type changed, so callers may break |
| `markup` | The JSX or HTML changed |
| `schema` | A database schema changed |
| `route` | An endpoint changed |

**Analogy:** repainting a shop inside (`body`) bothers few people. Moving its front door (`signature`) affects every visitor.

## Real example

In `mern-orders`, one line is added:

```diff
   ],
+  shippingAddress: { type: String, required: true },
 });
```

Result: `OrderSchema`, `modified`, detail `schema`. The file around it is not reported, because the schema has its own hash.

**Where in the code:** `packages/engine/src/change/`

**Check yourself:** A file could not be parsed in the new version. Should all its functions be "deleted"? <details><summary>Answer</summary>No, that would be false. ChangeScope reports the limitation <code>CHANGE_NOT_FULLY_ANALYZED</code> instead.</details>
