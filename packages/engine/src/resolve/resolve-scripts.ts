import type { Dependency, Entity, Range } from '@cs/contracts';
import ts from 'typescript';
import { enclosingEntity } from '../parse/enclosing.ts';
import type { ResolverOutput } from '../pipelines/stages.ts';
import { entityJoin, rangesOf } from './join.ts';
import { relativeModule } from './modules.ts';
import { createSources } from './program.ts';
import type { ScriptInput } from './types.ts';
import { type UseKind, usesIn } from './uses.ts';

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
 * The declarations of a symbol that a use can mean. A type and a value can share a name, and a
 * property can have both a getter and a setter.
 */
function declarationsFor(all: readonly ts.Declaration[], name: ts.Node, asType: boolean) {
  const usable = all.filter((declaration) => {
    // A module taken whole is no entity, and it starts where an unnamed export of it would.
    if (ts.isSourceFile(declaration)) return false;
    const onlyType =
      ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration);
    if (!asType) return !onlyType;
    return onlyType || ts.isClassLike(declaration) || ts.isEnumDeclaration(declaration);
  });
  if (!usable.some(ts.isAccessor)) return usable;
  const access = name.parent;
  const written =
    ts.isBinaryExpression(access.parent) &&
    access.parent.left === access &&
    access.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  return usable.filter(written ? ts.isSetAccessorDeclaration : ts.isGetAccessorDeclaration);
}

const hookName = /^use[A-Z0-9]/;

/** A component, or a method of a class component. */
function inComponent(source: Entity, ofFile: readonly Entity[]): boolean {
  if (source.kind === 'component') return true;
  if (source.kind !== 'method') return false;
  const owner = source.qualifiedName.slice(0, source.qualifiedName.lastIndexOf('.'));
  return ofFile.some((e) => e.kind === 'component' && e.qualifiedName === owner);
}

/** The type and the rule of a use (F04 spec, "Which edge"). */
function edgeOf(
  kind: UseKind,
  source: Entity | undefined,
  target: Entity | undefined,
  ofFile: readonly Entity[],
): [Dependency['type'], string] {
  const component = source !== undefined && inComponent(source, ofFile);
  const hook =
    target?.kind === 'hook' || (target?.kind === 'variable' && hookName.test(target.name));
  if (kind === 'call') return component && hook ? ['USES_HOOK', 'hook'] : ['CALLS', 'call'];
  if (kind === 'new') return ['CALLS', 'new'];
  if (kind === 'jsx') return component ? ['RENDERS', 'jsx'] : ['REFERENCES', 'jsx'];
  if (kind === 'element') return component ? ['RENDERS', 'jsx'] : ['REFERENCES', 'reference'];
  return ['REFERENCES', kind];
}

/** The kinds that own what is written in them outside a callable. */
const declarationKinds = new Set(['variable', 'type', 'interface', 'class', 'component']);

const before = (line: number, column: number, otherLine: number, otherColumn: number) =>
  line < otherLine || (line === otherLine && column < otherColumn);

/**
 * The sources of a use (F04 spec, "The source of a link"): the callable around it; else, for what
 * is not a call, the declarations around it, one for each name of a destructuring; else the file.
 */
function ownersOf(entities: readonly Entity[], path: string, at: Range, called: boolean): string[] {
  const enclosing = enclosingEntity(entities, path, {
    line: at.startLine,
    column: at.startColumn,
  });
  if (!enclosing) return [];
  if (called || enclosing.kind !== 'file') return [enclosing.id];

  let owners: Entity[] = [];
  for (const entity of entities) {
    const { startLine, startColumn, endLine, endColumn } = entity.range;
    if (!declarationKinds.has(entity.kind)) continue;
    if (before(at.startLine, at.startColumn, startLine, startColumn)) continue;
    if (!before(at.startLine, at.startColumn, endLine, endColumn)) continue;
    const held = owners[0]?.range;
    if (held && before(startLine, startColumn, held.startLine, held.startColumn)) continue;
    const same = held?.startLine === startLine && held.startColumn === startColumn;
    owners = same ? [...owners, entity] : [entity];
  }
  return owners.length > 0 ? owners.map((owner) => owner.id) : [enclosing.id];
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
  const byId = new Map(parsed.entities.map((entity) => [entity.id, entity]));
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

  /** The entity that a name stands for, when the file has a path of imports to it. */
  function findFrom(from: string) {
    return (name: ts.Node, asType: boolean): string | undefined => {
      const { checker } = sources;
      let symbol = ts.isShorthandPropertyAssignment(name.parent)
        ? checker.getShorthandAssignmentValueSymbol(name.parent)
        : checker.getSymbolAtLocation(name);
      // A module that is named, as in `lazy(() => import('m'))`, stands for its default export.
      if (symbol && ts.isStringLiteralLike(name)) {
        symbol = checker.tryGetMemberInModuleExports('default', symbol);
      }
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);

      const found = new Set<string>();
      for (const declaration of declarationsFor(symbol?.declarations ?? [], name, asType)) {
        const path = sources.pathOf(declaration.getSourceFile());
        if (path === undefined || !reaches(from).has(path)) continue;
        const target = entityOf(declaration);
        if (target !== undefined) found.add(target);
      }
      // Several entities, as for a value of a union type, are no one target.
      return found.size === 1 ? [...found][0] : undefined;
    };
  }

  for (const { path } of files) {
    const file = sources.sourceFile(path);
    if (!file) continue;
    const entities = entitiesOf.get(path) ?? [];
    for (const use of usesIn(file, findFrom(path))) {
      const range = rangeOf(use.at);
      const called = use.kind === 'call' || use.kind === 'new';
      const declared = use.declaring && entityOf(use.declaring);
      // A lazy import is a link from its binding only.
      if (use.kind === 'lazy-import' && !declared) continue;
      const owners = declared ? [declared] : ownersOf(entities, path, range, called);
      for (const owner of owners) {
        const [type, rule] = edgeOf(use.kind, byId.get(owner), byId.get(use.targetId), entities);
        link(type, rule, owner, use.targetId, range);
      }
    }
  }

  return { dependencies, unresolvedReferences: [], externalCallCount: 0, limitations: [] };
}
