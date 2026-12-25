import type { Entity, Range } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import { complexityOf } from './complexity.ts';
import { reactBaseNames, refinedKind } from './component.ts';
import { createEntity, numberKeys } from './entity.ts';
import { contentHash } from './hash.ts';
import { type Declaration, declarationsOf } from './script.ts';
import { signatureOf } from './signature.ts';
import type { ParseFile } from './types.ts';

/**
 * Leaves out broken declarations, and folds the overloads of a function or method into its
 * implementation, or into the first of them when there is none.
 */
function kept(declarations: Declaration[]): Declaration[] {
  const intact = declarations.filter((d) => !d.node.hasError).sort((a, b) => a.start - b.start);
  const key = (d: Declaration) => `${d.kind} ${d.qualifiedName}`;
  const implemented = new Set(intact.filter((d) => !d.signatureOnly).map(key));
  const signed = new Set<string>();
  return intact.filter((d) => {
    if (!d.signatureOnly) return true;
    if (implemented.has(key(d)) || signed.has(key(d))) return false;
    signed.add(key(d));
    return true;
  });
}

/** The entities declared in a JavaScript or TypeScript file. */
export function scriptEntities(
  commitSha: string,
  file: ParseFile,
  root: Node,
  text: string,
  rangeAt: (start: number, end: number) => Range,
): Entity[] {
  const reactBases = reactBaseNames(root);
  const declarations = declarationsOf(root);
  const isCallable = (d: Declaration) => d.kind === 'function' || d.kind === 'method';
  // What counts its own branches, so that they are not counted again around it.
  const separate = new Set(
    declarations.filter((d) => isCallable(d) || d.kind === 'class').map((d) => d.value.id),
  );
  const entities = kept(declarations).map((d) =>
    createEntity(commitSha, {
      kind: refinedKind(d, reactBases),
      name: d.name,
      qualifiedName: d.qualifiedName,
      layer: file.layer,
      package: file.package,
      path: file.path,
      range: rangeAt(d.start, d.end),
      exported: d.exported,
      contentHash: contentHash(d.node, text),
      ...(isCallable(d) && {
        signature: signatureOf(d.value),
        complexity: complexityOf(d.value, separate),
      }),
    }),
  );
  return numberKeys(commitSha, entities);
}
