# F11 — Follow-ups

## Open

### 1. The runner does not raise the heap limit of Node (not caused by F11)

- **Priority:** a separate fix of the runner, on a `/fix-` branch.
- **Effect:** SRS §5.1 allows the engine process 6 GB. Node's default heap limit was 4.5 GB on a computer with
  34 GB of memory, and it differs between computers. So a large project can end with an out-of-memory error of Node
  inside the limits of the SRS, and without the stable error code that NFR-10 asks for.
- **Seen:** T1 compared LibreChat `94707095c4` with its parent without a higher limit. Node chose 4,288 MB, and both
  runs ended in F04 of the base with exit code 134. The second printed "JavaScript heap out of memory"; the error
  text of the first was not kept. With 6,144 MB the same comparison finishes.
- **Fix:** start the engine with `--max-old-space-size=5632`, on the branch `raj/fix-runner-heap`. Not 6,144 MB: with
  that heap the whole process reached 6,277 to 6,288 MB, above the 6 GB. With 5,632 MB the LibreChat comparison runs
  out of memory in the head revision, and the runner reports `MEMORY_LIMIT_REACHED` (item 2 is about the memory
  itself). The worker (F17) needs the same limit for its child process.

### 2. A comparison of LibreChat is above the time and memory limits (not caused by F11)

- **Priority:** before G2, which measures LibreChat. The same work as F09 follow-up 6.
- **Effect:** SRS §5.1 allows 10 minutes and 6 GB (6,144 MB) for up to 10,000 source files. LibreChat has more, so F02
  keeps exactly 10,000, and the comparison is still above both. Nothing stops the run or reports it (NFR-03).
- **Seen:** T1 compared `94707095c4` with its parent, with a heap limit of 6,144 MB and engine 0.3.1, before any F11
  code. It took 1,097 s and 6,277 MB on mains power, and 1,022 s and 6,288 MB in a run that began on battery. The
  memory is that of the whole process. F04 takes about 57% of the time, and parsing about 31%.
- **Measured again by T10**, with the MongoDB part of F11: 830 s and 6,395 MB, on a day when the computer was faster.
  F11 added 39 s of it, and about 118 MB.
- **Suggested fix:** profile F03 and F04. Both revisions are indexed in full, although only one entity differs here.

### 3. A schema in a local variable of a function has no entity

- **Priority:** before T10. The owner decided on 2027-01-02 to build it: amendment A2 (AC31).
- **Done in T27.** Of these 100 models 99 now have the link. One of the 29 was no local `const`: the schema of
  `ChannelReply` is what a function returns, for which the spec makes no entity.
- **Effect:** the spec makes a schema of a module-level binding, of one written inside the `model` call, and of a
  whole export. A schema that a function keeps in a local `const` and then gives to `model('X', schema)` is none of
  these. Its model has no `USES_SCHEMA` link, and a change to the schema changes only the function around it, so
  impact does not reach what uses the model.
- **Seen:** T4 read the models, schemas and types of `packages/data-schemas` of LibreChat `94707095c4`. Of the 100
  models in `src/models` outside tests, 71 have the link. In all other 29 the schema is a local `const` of the
  function that makes the model.
- **Suggested fix:** when the second argument is a `const` of the same function that holds `new Schema(…)`, make a
  `schema` named `X.schema` of it, as for one written inside the call.

### 4. A collection is called deleted when the file that holds its name was not read

- **Priority:** before T10. The owner decided on 2027-01-02 to build it: amendment A2 (AC10).
  T17 reuses it for the paths of endpoints.
- **Done in T28** for collections. `resolve/file-trace.ts` records each file that is followed into.
- **Effect:** with `db.collection(NAME)`, where `NAME` is a constant of another file, a syntax error in the constant
  makes the collection unknown in that revision. F06 then reports it as deleted or added. The limitation
  `CHANGE_NOT_FULLY_ANALYZED` is there for the file of the constant, but the false entry is too (NFR-06).
- **Cause:** the spec counts "the files that use it" for a collection, and T9 hands over just those: the files that
  name it or call an operation on it. For an endpoint it counts every file that the path came through.
- **Seen:** T9, with a sample of two files. It also happens when the broken file only passes the name or the
  collection on.
- **Suggested fix:** let the reader of static values give the files it read too, and hand them over in `foundIn`.
