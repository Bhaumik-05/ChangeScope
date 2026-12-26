import type { Range } from '@cs/contracts';
import ts from 'typescript';
import { lineIndex } from '../parse/positions.ts';
import type { ParsedFile } from '../parse/types.ts';
import type { Sources } from './program.ts';

/** The range of a node, counted as F01 and F03 count it: the text has no byte order mark. */
export function rangesOf() {
  const indexes = new Map<ts.SourceFile, ReturnType<typeof lineIndex>>();
  return (node: ts.Node): Range => {
    const file = node.getSourceFile();
    const index = indexes.get(file) ?? lineIndex(file.text);
    indexes.set(file, index);
    return index(node.getStart(file), node.getEnd());
  };
}

const position = (path: string, { startLine, startColumn }: Range) =>
  `${path}:${startLine}:${startColumn}`;

/**
 * The entity that a declaration is, found by where its name is written and never by the name
 * itself. An overload has no name record, so only the implementation is one.
 */
export function entityJoin(sources: Sources, files: readonly ParsedFile[]) {
  const names = new Map<string, string>();
  for (const file of files) {
    for (const name of file.names) names.set(position(file.path, name.range), name.entityId);
  }
  const rangeOf = rangesOf();

  /** The entity that is recorded where a node starts, or where its name is written. */
  return (node: ts.Node): string | undefined => {
    const path = sources.pathOf(node.getSourceFile());
    if (path === undefined) return undefined;
    const written = ts.getNameOfDeclaration(node as ts.Declaration) ?? node;
    return names.get(position(path, rangeOf(written))) ?? names.get(position(path, rangeOf(node)));
  };
}
