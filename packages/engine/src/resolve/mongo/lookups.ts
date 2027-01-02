import type { ScriptContext } from '../context.ts';
import type { Definition, Lookup } from './definitions.ts';

/** What a lookup by name leads to. */
export type LookedUp =
  | { model: Definition }
  | {
      reason: 'ambiguous' | 'unknown-model' | 'computed-model';
      candidates: readonly Definition[];
    };

/**
 * Finds the model that is registered by the name of a lookup (F11 spec, "Lookup by name"): in the
 * package of the lookup or, when it has none there, in the repository.
 */
export function modelLookup(
  { sources, tests, fileEntity }: ScriptContext,
  definitions: Iterable<Definition>,
) {
  const pathOf = (node: Definition['made']) => sources.pathOf(node.getSourceFile()) ?? '';
  const packageOf = (path: string) => fileEntity(path)?.package;
  const byName = new Map<string, Definition[]>();
  for (const each of definitions) {
    const name = each.model?.lookupName;
    if (name === undefined) continue;
    byName.set(name, [...(byName.get(name) ?? []), each]);
  }

  return ({ at, name }: Lookup): LookedUp => {
    if (name === undefined) return { reason: 'computed-model', candidates: [] };
    const from = pathOf(at);
    const seen = (byName.get(name) ?? []).filter(
      ({ made }) => tests.has(from) || !tests.has(pathOf(made)),
    );
    const own = seen.filter(({ made }) => packageOf(pathOf(made)) === packageOf(from));
    const candidates = own.length > 0 ? own : seen;
    const [model, another] = candidates;
    if (!model) return { reason: 'unknown-model', candidates };
    return another ? { reason: 'ambiguous', candidates } : { model };
  };
}
