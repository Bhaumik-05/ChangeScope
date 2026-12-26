import type { Range } from '@cs/contracts';

/**
 * Gives the same ranges as `rangeOf` in the contracts, but reads the text once instead of from the
 * start for every position, which is too slow for a large file.
 */
export function lineIndex(text: string): (startOffset: number, endOffset: number) => Range {
  const starts = [text.startsWith('\uFEFF') ? 1 : 0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);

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
