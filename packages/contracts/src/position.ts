import { z } from 'zod';

const line = z.int().min(1);

/** Lines and columns start at 1. Columns count UTF-16 code units. The end column is one past the last character. */
export const RangeSchema = z.strictObject({
  startLine: line,
  startColumn: line,
  endLine: line,
  endColumn: line,
});
export type Range = z.infer<typeof RangeSchema>;

const BYTE_ORDER_MARK = '\uFEFF';

function positionAt(text: string, offset: number): { line: number; column: number } {
  const bom = text.startsWith(BYTE_ORDER_MARK) ? 1 : 0;
  let lineNumber = 1;
  let lineStart = bom;
  for (let i = bom; i < offset; i += 1) {
    if (text[i] === '\n') {
      lineNumber += 1;
      lineStart = i + 1;
    }
  }
  return { line: lineNumber, column: Math.max(offset - lineStart, 0) + 1 };
}

/**
 * The range of `text[startOffset, endOffset)`, with offsets in UTF-16 code units of the text as
 * read, so a byte order mark counts in the offsets but not in the columns. A CRLF is one line break.
 */
export function rangeOf(text: string, startOffset: number, endOffset: number): Range {
  const start = positionAt(text, startOffset);
  const end = positionAt(text, endOffset);
  return {
    startLine: start.line,
    startColumn: start.column,
    endLine: end.line,
    endColumn: end.column,
  };
}
