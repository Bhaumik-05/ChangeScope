import type { Entity, EntityKind, Range } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import { complexityOf } from './complexity.ts';
import { createEntity } from './entity.ts';
import { contentHash } from './hash.ts';
import { endOf } from './script.ts';
import { signatureOf } from './signature.ts';
import type { ParseFile } from './types.ts';

export interface FileSource {
  commitSha: string;
  file: ParseFile;
  text: string;
  rangeAt: (start: number, end: number) => Range;
}

export interface Callable {
  kind: EntityKind;
  name: string;
  qualifiedName: string;
  exported: boolean;
  /** The function or method node, which the signature and complexity are read from. */
  fn: Node;
  /** What makes up the declaration, when that is more than `fn`: its tokens are the hash. */
  parts?: readonly Node[];
  /** Offsets of the declaration, when they are not those of `fn`. */
  start?: number;
  end?: number;
}

/**
 * The entity of a function or method. F11 uses it for an inline route handler. `declared` holds the
 * nodes inside it that are entities of their own and so are not part of its hash, and `separate`
 * those that count their own complexity.
 */
export function buildCallableEntity(
  { commitSha, file, text, rangeAt }: FileSource,
  { kind, name, qualifiedName, exported, fn, parts = [fn], start, end }: Callable,
  declared: ReadonlySet<number> = new Set(),
  separate: ReadonlySet<number> = new Set(),
): Entity {
  return createEntity(commitSha, {
    kind,
    name,
    qualifiedName,
    layer: file.layer,
    package: file.package,
    path: file.path,
    range: rangeAt(start ?? fn.startIndex, end ?? endOf(fn)),
    exported,
    signature: signatureOf(fn),
    complexity: complexityOf(fn, separate),
    contentHash: contentHash(parts, text, declared),
  });
}
