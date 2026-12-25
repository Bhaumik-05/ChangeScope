import type { Entity, Range } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import { buildCallableEntity } from './callable.ts';
import { reactBaseNames, refinedKind } from './component.ts';
import { createEntity, numberKeys } from './entity.ts';
import { contentHash } from './hash.ts';
import { exportsOf, importsOf } from './records.ts';
import { type Declaration, declarationsOf } from './script.ts';
import type { ParseFile, Records } from './types.ts';

/**
 * Leaves out broken declarations, and folds the overloads of a function or method into its
 * implementation, or into the first of them when there is none.
 */
function kept(declarations: Declaration[]): Declaration[] {
  const intact = declarations.filter((d) => !d.node.hasError).sort((a, b) => a.start - b.start);
  const key = (d: Declaration) => `${d.kind} ${d.qualifiedName} ${d.group}`;
  const implemented = new Set(intact.filter((d) => !d.signatureOnly).map(key));
  const broken = new Set(declarations.filter((d) => d.node.hasError && !d.signatureOnly).map(key));
  const overloads = new Map<string, Declaration>();
  const result: Declaration[] = [];

  for (const d of intact) {
    const earlier = overloads.get(key(d));
    if (d.signatureOnly) {
      // What the overloads stand for has an error, so there is no entity.
      if (broken.has(key(d)) && !implemented.has(key(d))) continue;
      if (earlier) earlier.parts.push(...d.parts);
      else {
        overloads.set(key(d), d);
        if (!implemented.has(key(d))) result.push(d);
      }
      continue;
    }
    if (earlier) d.parts.unshift(...earlier.parts);
    overloads.delete(key(d));
    result.push(d);
  }
  return result;
}

const isCallable = (d: Declaration) => d.kind === 'function' || d.kind === 'method';

/**
 * The entities declared in a JavaScript or TypeScript file, and the nodes that make them up, which
 * are not part of the file's own tokens.
 */
export function scriptEntities(
  commitSha: string,
  file: ParseFile,
  root: Node,
  text: string,
  rangeAt: (start: number, end: number) => Range,
): { entities: Entity[]; declared: Set<number> } & Records {
  const declarations = declarationsOf(root);
  // What counts its own branches, so that they are not counted again around it.
  const separate = new Set(
    declarations.filter((d) => isCallable(d) || d.kind === 'class').map((d) => d.value.id),
  );
  const found = kept(declarations);
  // A keyword such as `const` is hashed with each declarator, and stays in what is around them.
  const declared = new Set(
    found.flatMap((d) => d.parts.filter((part) => part.isNamed).map((part) => part.id)),
  );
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
  // What a wrapper such as `memo(App)` can export: a function or class, here or imported.
  const wrappable = new Set([
    ...found.filter((d) => isCallable(d) || d.kind === 'class').map((d) => d.qualifiedName),
    ...imports.flatMap((record) => record.names.map((name) => name.local)),
  ]);

  const entities = found.map((d) => {
    const { name, qualifiedName, exported, parts, start, end } = d;
    const kind = refinedKind(d, reactBases);
    const declaration = { kind, name, qualifiedName, exported };
    if (isCallable(d)) {
      const callable = { ...declaration, fn: d.value, parts, start, end };
      return buildCallableEntity(source, callable, declared, separate);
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
    declared,
    imports,
    exports: exportsOf(root, rangeAt, wrappable),
    names: found.map((d, i) => ({
      entityId: numbered[i]?.id ?? '',
      range: rangeAt(d.nameAt.startIndex, d.nameAt.endIndex),
    })),
  };
}
