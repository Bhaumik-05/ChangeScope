import type { Entity } from '@cs/contracts';

export interface Position {
  line: number;
  column: number;
}

const callables = new Set(['function', 'component', 'hook', 'method']);

const compare = (line: number, column: number, otherLine: number, otherColumn: number) =>
  line - otherLine || column - otherColumn;

/**
 * The entity that code at a position belongs to (FR-10): the innermost named function, component,
 * hook or method around it, or the file.
 */
export function enclosingEntity(
  entities: readonly Entity[],
  path: string,
  { line, column }: Position,
): Entity | undefined {
  let innermost: Entity | undefined;
  let file: Entity | undefined;
  for (const entity of entities) {
    if (entity.path !== path) continue;
    if (entity.kind === 'file' || entity.kind === 'document') file = entity;
    // A class component is a class, not a callable: it has no signature.
    if (!callables.has(entity.kind) || entity.signature === undefined) continue;
    const { startLine, startColumn, endLine, endColumn } = entity.range;
    if (compare(line, column, startLine, startColumn) < 0) continue;
    if (compare(line, column, endLine, endColumn) >= 0) continue;
    const inner = innermost?.range;
    if (!inner || compare(startLine, startColumn, inner.startLine, inner.startColumn) > 0) {
      innermost = entity;
    }
  }
  return innermost ?? file;
}
