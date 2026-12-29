import type { Entity, Range } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import { buildCallableEntity } from './callable.ts';
import { reactBaseNames, refinedKind } from './component.ts';
import { createEntity, numberKeys } from './entity.ts';
import { contentHash } from './hash.ts';
import { isCallable, nestedIn } from './nested.ts';
import { exportsOf, importsOf } from './records.ts';
import { type Declaration, declarationsOf } from './script.ts';
import type { ParseFile, Records } from './types.ts';

/**
 * The entities declared in a JavaScript or TypeScript file, and the nodes that make them up, which
 * are not part of the file's own tokens. `found` holds the declaration of each entity, in the same
 * order.
 */
export function scriptEntities(
  commitSha: string,
  file: ParseFile,
  root: Node,
  text: string,
  rangeAt: (start: number, end: number) => Range,
): { entities: Entity[]; found: Declaration[]; declared: Set<number> } & Records {
  const declarations = declarationsOf(root);
  const { found, declared, separate } = nestedIn(declarations);
  const reactBases = reactBaseNames(root);

  const source = { commitSha, file, text, rangeAt };

  // The names of one destructuring share their tokens, which are hashed once.
  const hashes = new Map<string, string>();
  const hashOf = (parts: readonly Node[]) => {
    const key = parts.map((part) => part.id).join(' ');
    const hash = hashes.get(key) ?? contentHash(parts, text, declared);
    hashes.set(key, hash);
    return hash;
  };

  const imports = importsOf(root, rangeAt);
  // What a wrapper other than React's can export: a function or class of this file.
  const wrappable = new Set(
    found.filter((d) => isCallable(d) || d.kind === 'class').map((d) => d.qualifiedName),
  );

  const entities = found.map((d) => {
    const { name, qualifiedName, exported, parts, start, end } = d;
    const kind = refinedKind(d, reactBases);
    const declaration = { kind, name, qualifiedName, exported };
    if (isCallable(d)) {
      const callable = { ...declaration, fn: d.value, parts, start, end };
      return buildCallableEntity(source, callable, { declared, separate });
    }
    return createEntity(commitSha, {
      ...declaration,
      layer: file.layer,
      package: file.package,
      path: file.path,
      range: rangeAt(start, end),
      contentHash: hashOf(parts),
    });
  });
  const numbered = numberKeys(commitSha, entities);
  return {
    entities: numbered,
    found,
    declared,
    imports,
    exports: exportsOf(root, rangeAt, wrappable),
    names: found.map((d, i) => ({
      entityId: numbered[i]?.id ?? '',
      range: rangeAt(d.nameAt.startIndex, d.nameAt.endIndex),
    })),
  };
}
