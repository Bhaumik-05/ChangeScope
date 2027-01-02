import type { Range } from '@cs/contracts';

/** Where each line starts. A byte order mark is not part of the first. */
function lineStarts(text: string): number[] {
  const starts = [text.startsWith('\uFEFF') ? 1 : 0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

/** Gives the offset of a line and column. The lines are found once. */
export function offsetReader(text: string): (line: number, column: number) => number {
  const starts = lineStarts(text);
  return (line, column) => (starts[line - 1] ?? 0) + column - 1;
}

/** Reads the text that a range covers. The lines are found once, for all ranges of a file. */
export function textReader(text: string): (range: Range) => string {
  const offset = offsetReader(text);
  return ({ startLine, startColumn, endLine, endColumn }) =>
    text.slice(offset(startLine, startColumn), offset(endLine, endColumn));
}

/**
 * Gives the same ranges as `rangeOf` in the contracts, but reads the text once instead of from the
 * start for every position, which is too slow for a large file.
 */
export function lineIndex(text: string): (startOffset: number, endOffset: number) => Range {
  const starts = lineStarts(text);

  function positionAt(offset: number): { line: number; column: number } {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: Math.max(offset - (starts[low] ?? 0), 0) + 1 };
  }

  return (startOffset, endOffset) => {
    const start = positionAt(startOffset);
    const end = positionAt(endOffset);
    return {
      startLine: start.line,
      startColumn: start.column,
      endLine: end.line,
      endColumn: end.column,
    };
  };
}
