/** What a run gives, and the files that were followed into for it. */
export interface Traced<T> {
  value: T;
  files: ReadonlySet<string>;
}

/**
 * Records the files that following an expression goes through, also those that only pass something
 * on: what is known of it depends on each of them (F11 spec, "A file that was not read").
 */
export function fileTrace() {
  const open: Set<string>[] = [];
  return {
    /** Adds files to every run that is being recorded. */
    note(files: Iterable<string>): void {
      if (open.length === 0) return;
      for (const path of files) for (const held of open) held.add(path);
    },
    during<T>(run: () => T): Traced<T> {
      const files = new Set<string>();
      open.push(files);
      try {
        return { value: run(), files };
      } finally {
        open.pop();
      }
    },
  };
}
