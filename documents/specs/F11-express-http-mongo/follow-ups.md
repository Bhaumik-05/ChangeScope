# F11 — Follow-ups

## Open

### 1. The runner does not raise the heap limit of Node (not caused by F11)

- **Priority:** a separate fix of the runner, on a `/fix-` branch.
- **Effect:** SRS §5.1 allows the engine process 6 GB. Node's default heap limit was 4.5 GB on a computer with
  34 GB of memory, and it differs between computers. So a large project can end with an out-of-memory error of Node
  inside the limits of the SRS, and without the stable error code that NFR-10 asks for.
- **Seen:** by reading the limit from Node (`v8.getHeapStatistics()`) and the runner, which does not set it. No crash
  was reproduced yet. T1 notes whether LibreChat ends without a higher limit.
- **Suggested fix:** start the engine with `--max-old-space-size=6144`. The worker (F17) needs the same for its child
  process.
