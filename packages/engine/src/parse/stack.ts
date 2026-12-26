/*
 * The trees are walked with explicit stacks: a file within the size limit can nest deeper than the
 * call stack, and can have more siblings than a spread argument list holds.
 */

/** Pushes the items so that the first of them is popped first. */
export function pushReversed<T>(stack: T[], items: readonly T[]): void {
  for (let i = items.length - 1; i >= 0; i -= 1) stack.push(items[i] as T);
}
