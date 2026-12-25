import type { Declaration } from './script.ts';

/**
 * Leaves out broken declarations, and folds the overloads of a function or method into its
 * implementation, or into the first of them when there is none.
 */
export function kept(declarations: Declaration[]): Declaration[] {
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

export const isCallable = (d: Declaration) => d.kind === 'function' || d.kind === 'method';

/** What the declarations inside a node take from what is around them. */
export function nestedIn(declarations: Declaration[]): {
  found: Declaration[];
  /** The nodes that are hashed as entities of their own. */
  declared: Set<number>;
  /** The functions and classes, which count their own branches. */
  separate: Set<number>;
} {
  const separate = new Set(
    declarations.filter((d) => isCallable(d) || d.kind === 'class').map((d) => d.value.id),
  );
  const found = kept(declarations);
  // A keyword such as `const` is hashed with each declarator, and stays in what is around them.
  const declared = new Set(
    found.flatMap((d) => d.parts.filter((part) => part.isNamed).map((part) => part.id)),
  );
  return { found, declared, separate };
}
