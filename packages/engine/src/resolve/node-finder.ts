import type { Range } from '@cs/contracts';
import ts from 'typescript';
import { offsetReader } from '../parse/positions.ts';
import type { ScriptContext } from './context.ts';

/** Finds the innermost node that is written at exactly a range. */
export function nodeFinder({ sources }: Pick<ScriptContext, 'sources'>) {
  const readers = new Map<string, ReturnType<typeof offsetReader>>();
  return (path: string, range: Range): ts.Node | undefined => {
    const file = sources.sourceFile(path);
    if (!file) return undefined;
    const offsetAt = readers.get(path) ?? offsetReader(file.text);
    readers.set(path, offsetAt);
    const start = offsetAt(range.startLine, range.startColumn);
    const end = offsetAt(range.endLine, range.endColumn);
    let node: ts.Node = file;
    for (let inner: ts.Node | undefined = file; inner; ) {
      node = inner;
      inner = ts.forEachChild(node, (child) =>
        child.pos <= start && end <= child.end ? child : undefined,
      );
    }
    return node.getStart(file) === start && node.end === end ? node : undefined;
  };
}
