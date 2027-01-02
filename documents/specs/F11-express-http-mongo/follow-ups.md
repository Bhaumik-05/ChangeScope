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
- **Suggested fix:** profile F03 and F04. Both revisions are indexed in full, although only one entity differs here.
