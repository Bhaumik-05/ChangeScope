import type { Dependency, Entity } from '@cs/contracts';
import ts from 'typescript';
import { enclosingEntity } from '../parse/enclosing.ts';
import type { ResolverOutput } from '../pipelines/stages.ts';
import { entityJoin, rangesOf } from './join.ts';
import { relativeModule } from './modules.ts';
import { createSources } from './program.ts';
import type { ScriptInput } from './types.ts';

const scriptGrammars = new Set(['javascript', 'typescript', 'tsx']);

/** The files that each file reaches through its imports, itself included. */
function reachable(imports: ReadonlyMap<string, ReadonlySet<string>>) {
  const found = new Map<string, Set<string>>();
  return (from: string): ReadonlySet<string> => {
    const held = found.get(from);
    if (held) return held;
    const seen = new Set([from]);
    // A set also visits what is added to it while it is walked, so cycles end.
    for (const path of seen) for (const next of imports.get(path) ?? []) seen.add(next);
    found.set(from, seen);
    return seen;
  };
}

/**
 * The dependencies between the JavaScript and TypeScript entities of one revision (FR-11, FR-13).
 * Nothing of the repository is executed or read from disk.
 */
export function resolveScripts({ parsable, parsed }: ScriptInput): ResolverOutput {
  const files = parsed.files
    .filter((file) => scriptGrammars.has(file.grammar))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const scripts = new Set(files.map((file) => file.path));
  const texts = new Map(
    parsable
      .filter((file) => scripts.has(file.path))
      .map((file) => [file.path, file.text.replace(/^\uFEFF/, '')]),
  );
  const sources = createSources(texts, (from, specifier) =>
    relativeModule(from, specifier, scripts),
  );
  const entityOf = entityJoin(sources, files);
  const rangeOf = rangesOf();

  const entitiesOf = new Map<string, Entity[]>();
  for (const entity of parsed.entities) {
    const held = entitiesOf.get(entity.path);
    if (held) held.push(entity);
    else entitiesOf.set(entity.path, [entity]);
  }
  const fileEntity = (path: string) => entitiesOf.get(path)?.find((e) => e.kind === 'file');

  const dependencies: Dependency[] = [];
  const link = (
    type: Dependency['type'],
    rule: string,
    sourceId: string | undefined,
    targetId: string | undefined,
    range: Dependency['evidence'][number],
  ) => {
    if (sourceId === undefined || targetId === undefined) return;
    dependencies.push({
      sourceId,
      targetId,
      type,
      status: 'resolved',
      rule,
      evidence: [range],
    });
  };

  const imports = new Map<string, Set<string>>();
  for (const file of files) {
    const targets = new Set<string>();
    imports.set(file.path, targets);
    for (const { specifier, range } of file.imports) {
      if (specifier === undefined) continue;
      const target = relativeModule(file.path, specifier, scripts);
      if (target === undefined) continue;
      targets.add(target);
      link('IMPORTS', 'import', fileEntity(file.path)?.id, fileEntity(target)?.id, range);
    }
  }
  const reaches = reachable(imports);

  /** The entity that a call's callee names, when the file has a path of imports to it. */
  function calleeOf(callee: ts.Expression, from: string): string | undefined {
    if (!ts.isIdentifier(callee)) return undefined;
    let symbol = sources.checker.getSymbolAtLocation(callee);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
      symbol = sources.checker.getAliasedSymbol(symbol);
    }
    for (const declaration of symbol?.declarations ?? []) {
      const path = sources.pathOf(declaration.getSourceFile());
      if (path === undefined || !reaches(from).has(path)) continue;
      const target = entityOf(declaration);
      if (target !== undefined) return target;
    }
    return undefined;
  }

  for (const { path } of files) {
    const file = sources.sourceFile(path);
    if (!file) continue;
    const entities = entitiesOf.get(path) ?? [];
    // A list, not recursion, which a deeply nested file would overflow.
    const pending: ts.Node[] = [file];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      ts.forEachChild(node, (child) => {
        pending.push(child);
      });
      if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) continue;
      const range = rangeOf(node);
      const source = enclosingEntity(entities, path, {
        line: range.startLine,
        column: range.startColumn,
      });
      const rule = ts.isNewExpression(node) ? 'new' : 'call';
      link('CALLS', rule, source?.id, calleeOf(node.expression, path), range);
    }
  }

  return { dependencies, unresolvedReferences: [], externalCallCount: 0, limitations: [] };
}
