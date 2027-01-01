import {
  type Dependency,
  type Entity,
  type Limitation,
  type Range,
  shorten,
  type UnresolvedReference,
} from '@cs/contracts';
import ts from 'typescript';
import { enclosingEntity } from '../parse/enclosing.ts';
import { textReader } from '../parse/positions.ts';
import type { ResolverOutput } from '../pipelines/stages.ts';
import { callClassifier } from './calls.ts';
import { readConfigs } from './config.ts';
import { type Found, follower, isGlobalName, means, type Value } from './follow.ts';
import { entityJoin, rangesOf } from './join.ts';
import { moduleResolver } from './modules.ts';
import { createSources, nestedTooDeeply } from './program.ts';
import {
  declaredAlike,
  importedSpecifier,
  isInherited,
  isRequire,
  isSet,
  unwrap,
} from './syntax.ts';
import type { ScriptInput } from './types.ts';
import { type Explain, type Find, type Missing, type UseKind, usesIn } from './uses.ts';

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
  // A module taken whole is no entity, and it starts where an unnamed export of it would.
  const usable = all.filter((d) => !ts.isSourceFile(d) && means(d, asType));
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

/**
 * Whether a declaration or value is written at the top level of its module, where it has an entity
 * of its own if F03 makes one: not a parameter, a local value or a property.
 */
function atModuleLevel({ node, at = [] }: Extract<Value, { node: ts.Node }>): boolean {
  const topLevel = (each: ts.Node) => ts.isSourceFile(each.parent);
  // The places of an exported value are those of its statement.
  if (at.some(topLevel)) return true;
  let declared = node;
  while (ts.isBindingElement(declared)) declared = declared.parent.parent;
  if (ts.isVariableDeclaration(declared)) {
    const statement = declared.parent.parent;
    return ts.isVariableStatement(statement) && topLevel(statement);
  }
  return ts.isDeclarationStatement(declared) && topLevel(declared);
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

/** The classes written in a file. A list, not recursion, which a deeply nested file would overflow. */
function classesIn(file: ts.SourceFile): ts.ClassLikeDeclaration[] {
  const found: ts.ClassLikeDeclaration[] = [];
  const pending: ts.Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (ts.isClassLike(node)) found.push(node);
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return found;
}

/** The nodes that can give a class its name: itself, and what it is assigned or exported to. */
function namedBy(declared: ts.ClassLikeDeclaration): ts.Node[] {
  const places: ts.Node[] = [declared];
  let value: ts.Node = declared;
  for (let node = declared.parent; ; value = node, node = node.parent) {
    if (ts.isExpression(node) && !ts.isBinaryExpression(node) && unwrap(node) !== node) continue;
    const given =
      (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        node.right === value) ||
      (ts.isVariableDeclaration(node) && node.initializer === value) ||
      ts.isExportAssignment(node);
    if (!given) return places;
    places.push(node);
  }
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
export function resolveScripts(input: ScriptInput): ResolverOutput {
  // What `nestedTooDeeply` does not foresee, such as a chain through many files, still overflows
  // the compiler. The files where it does are left out, and the others are resolved again, by a
  // new compiler: one that overflowed can give wrong types.
  const dropped = new Set<string>();
  for (;;) {
    const before = dropped.size;
    const output = resolveWithout(dropped, input);
    if (dropped.size === before) return output;
  }
}

/** Adds each file that overflows the stack to `dropped`; then what it returns is not to be used. */
function resolveWithout(
  dropped: Set<string>,
  { files: tree, parsable, configs, parsed }: ScriptInput,
): ResolverOutput {
  const written = new Map(
    parsable.map((file) => [file.path, file.text.replace(/^\uFEFF/, '')] as const),
  );
  const limitations: Limitation[] = [];
  const files = parsed.files
    .filter((file) => scriptGrammars.has(file.grammar))
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .filter(({ path }) => {
      if (!dropped.has(path) && !nestedTooDeeply(path, written.get(path) ?? '')) return true;
      limitations.push({
        code: 'PARSE_ERROR',
        message: 'The file is nested too deeply to be analyzed.',
        path,
      });
      return false;
    });
  const scripts = new Set(files.map((file) => file.path));
  // In the order of `files`: what the compiler makes of a clashing global depends on it.
  const texts = new Map(files.map(({ path }) => [path, written.get(path) ?? '']));

  // A script that F03 gave no entities, or that is too deep, is still a target of imports.
  const blocked = new Map<string, 'skipped-target' | 'no-entity'>();
  for (const file of parsable) {
    if (/^(js|jsx|ts|tsx)$/.test(file.fileType) && !scripts.has(file.path)) {
      blocked.set(file.path, 'no-entity');
    }
  }
  for (const file of tree) {
    if (file.skipReason !== undefined) blocked.set(file.path, 'skipped-target');
  }
  const read = readConfigs(configs);
  const moduleOf = moduleResolver({
    scripts,
    files: new Set(tree.map((file) => file.path)),
    blocked,
    configs: read,
  });
  /** The script file that a specifier names, or nothing. */
  const scriptOf = (from: string, specifier: string) => {
    const module = moduleOf(from, specifier);
    return module.kind === 'script' ? module.path : undefined;
  };
  const sources = createSources(texts, scriptOf);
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
      const target = scriptOf(file.path, specifier);
      if (target === undefined) continue;
      targets.add(target);
      link('IMPORTS', 'import', fileEntity(file.path)?.id, fileEntity(target)?.id, range);
    }
  }
  const reaches = reachable(imports);

  const tests = new Set(tree.filter((file) => file.role === 'test').map((file) => file.path));
  const follow = follower({
    ...sources,
    isTest: (path) => tests.has(path),
    resolve: scriptOf,
    isExternal: (from, specifier) => moduleOf(from, specifier).kind === 'external',
  });

  /**
   * The entities of a value, when the file has a path of imports to it: several only for one that
   * is defined more than once.
   */
  function targetsOf(value: Value, from: string): string[] {
    if ('module' in value) return [];
    const path = sources.pathOf(value.node.getSourceFile());
    if (path === undefined || !reaches(from).has(path)) return [];
    return entitiesAt(value);
  }

  function entitiesAt(value: Value): string[] {
    if ('module' in value) return [];
    const own = ownEntities(value);
    if (own.length > 0) return own;
    return value.readFrom?.map(ownEntities).find((ids) => ids.length > 0) ?? [];
  }

  function ownEntities(value: Value): string[] {
    if ('module' in value) return [];
    for (const place of [...(value.at ?? []), value.node]) {
      // Of overloads only one has an entity.
      const targets = new Set(declaredAlike(place).flatMap((each) => entityOf(each) ?? []));
      if (targets.size > 0) return [...targets];
    }
    return [];
  }

  /**
   * What `import('m').a.b` names. It is its own path to the module, so no `import` statement is
   * asked for.
   */
  function importedType(from: string, node: ts.ImportTypeNode): Value[] | Missing {
    const { argument, qualifier } = node;
    const literal = ts.isLiteralTypeNode(argument) ? argument.literal : undefined;
    const target =
      literal && ts.isStringLiteral(literal) ? scriptOf(from, literal.text) : undefined;
    if (target === undefined || !qualifier) return [];
    let values: Value[] = [{ module: target }];
    for (const name of qualifier.getText().split('.')) {
      const [value] = values;
      if (!value) return [];
      const found = follow.step(value, name);
      if (found === 'opaque') return [];
      if (found.conflict) {
        return { reason: 'ambiguous', candidates: found.values.flatMap(entitiesAt) };
      }
      if (found.values.length === 0) return { reason: 'unknown-export', candidates: [] };
      values = found.values;
    }
    return values;
  }

  /** The one entity of these values; several, as for a union type, are no one target. */
  function onlyTarget(values: readonly Value[], from: string): string | undefined {
    const found = new Set(values.flatMap((value) => targetsOf(value, from)));
    return found.size === 1 ? [...found][0] : undefined;
  }

  /**
   * Whether the values of a name are declarations of the project, one of them at the top level of
   * its module, and none has an entity.
   */
  function noneHasEntity(values: readonly Value[], from: string): boolean {
    const declared = values.flatMap((value) => {
      if ('module' in value) return [];
      const path = sources.pathOf(value.node.getSourceFile());
      return path !== undefined && reaches(from).has(path) ? [value] : [];
    });
    return (
      declared.some(atModuleLevel) && !declared.some((value) => targetsOf(value, from).length > 0)
    );
  }

  /**
   * Whether `name` is written only to be destructured, into names that each lead to an entity:
   * then its members are used, and not the value itself.
   */
  function onlyTakenApart(name: ts.Identifier, from: string): boolean {
    const declaration = name.parent;
    if (!ts.isVariableDeclaration(declaration) || declaration.initializer !== name) return false;
    const pattern = declaration.name;
    return (
      ts.isObjectBindingPattern(pattern) &&
      pattern.elements.every(
        (element) =>
          !element.dotDotDotToken &&
          ts.isIdentifier(element.name) &&
          onlyTarget(follow.named(element.name), from) !== undefined,
      )
    );
  }

  /** Whether what a member is called on is reported as having no entity. */
  function onReported(callee: ts.Expression, find: Find, explain: Explain): boolean {
    let receiver = unwrap(callee);
    while (ts.isPropertyAccessExpression(receiver) || ts.isElementAccessExpression(receiver)) {
      receiver = unwrap(receiver.expression);
      // A module that is required here is not reported itself: only its members are used.
      if (isRequire(receiver)) return false;
      const name = ts.isPropertyAccessExpression(receiver) ? receiver.name : receiver;
      if (find(name, false) !== undefined) return false;
      if (explain(name)?.reason === 'no-entity') return true;
    }
    return false;
  }

  /** The values of a name that `find` gives nothing for. */
  function explainFrom(from: string) {
    const noEntity: Missing = { reason: 'no-entity', candidates: [] };
    const lacks = lacksEntityFrom(from);
    return (name: ts.Node): Missing | undefined => {
      const candidates = declaredTwice.get(name);
      if (candidates) return { reason: 'ambiguous', candidates };
      if (isRequire(name)) {
        const value = follow.evaluate(name);
        if (!value) return undefined;
        // The module itself can be several things, as `checkImports` reports for a binding.
        const several = 'module' in value ? follow.wholesOf(value.module) : [];
        const candidates = several.flatMap((each) => targetsOf(each, from));
        return candidates.length > 0 ? { reason: 'ambiguous', candidates } : noEntity;
      }
      if (!ts.isImportTypeNode(name)) return lacks(name) ? noEntity : undefined;
      const found = importedType(from, name);
      if (!Array.isArray(found)) return found;
      return found.length > 0 ? noEntity : undefined;
    };
  }

  function lacksEntityFrom(from: string) {
    return (name: ts.Node): boolean => {
      const ofModule = (module: string, exported: string, asType?: boolean) => {
        const found = follow.lookup(module, exported, asType);
        return found !== 'opaque' && !found.conflict && noneHasEntity(found.values, from);
      };
      if (ts.isStringLiteralLike(name)) {
        const target = scriptOf(from, name.text);
        return target !== undefined && ofModule(target, 'default', false);
      }
      if (!ts.isIdentifier(name)) return false;
      const parent = name.parent;
      const owner =
        ts.isPropertyAccessExpression(parent) && parent.name === name
          ? parent.expression
          : ts.isQualifiedName(parent) && parent.right === name
            ? parent.left
            : undefined;
      if (owner === undefined) {
        const values = follow.named(name);
        if (onlyTakenApart(name, from) || !noneHasEntity(values, from)) return false;
        // A member that can be several things is reported at the import, not on what has it.
        const either = ts.isPropertyAccessExpression(parent) ? parent.name.text : undefined;
        return either === undefined || !values.some((value) => isEither(value, either));
      }
      // A member of a value links or reports the value itself; a module has only its exports.
      const base = ts.isIdentifier(owner)
        ? follow.named(owner)[0]
        : ts.isQualifiedName(owner)
          ? undefined
          : follow.evaluate(owner as ts.Expression);
      return !!base && 'module' in base && ofModule(base.module, name.text);
    };
  }

  /**
   * The entities that `owner.name` can be, when the value of `owner` can be of several types that
   * have the member; nothing when it can be of only one. A member can have no entity of its own.
   */
  function eitherOf(owner: ts.Expression, name: string, from: string): string[] | undefined {
    const values = follow.choices(owner, name);
    const found = [...new Set(values.flatMap((value) => targetsOf(value, from)))];
    return values.length > 1 && found.length > 0 ? found : undefined;
  }

  /** Whether a member of a value can be one of several things. */
  function isEither(value: Value, name: string): boolean {
    // Of a declaration or value, only what is added to `module.exports` can be several things.
    if ('node' in value && value.assignedIn === undefined) return false;
    const found = follow.step(value, name);
    return found !== 'opaque' && !!found.conflict;
  }

  /** The `a` of `a.b.c`, or what else a chain of members starts at. */
  function rootOf(owner: ts.Node): ts.Node {
    let root = owner;
    for (;;) {
      if (ts.isQualifiedName(root)) root = root.left;
      else if (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
        root = unwrap(root.expression);
      } else return root;
    }
  }

  /** Whether `a` of `a.b.c` is a name with no binding in its file. */
  function startsAtGlobal(owner: ts.Node): boolean {
    const root = rootOf(owner);
    if (!ts.isIdentifier(root)) return false;
    const symbol = sources.checker.getSymbolAtLocation(root);
    return !!symbol && isGlobalName(symbol, root.getSourceFile(), sources.pathOf);
  }

  /**
   * A member that a module taken whole does not give. It is reported as a name of an `import` is:
   * once, at the statement that takes the module.
   */
  function reportMember(from: string, owner: ts.Node, reason: string, values: Value[]) {
    const root = rootOf(owner);
    if (!ts.isIdentifier(root)) return;
    const declaration = sources.checker.getSymbolAtLocation(root)?.declarations?.[0];
    const specifier = declaration && importedSpecifier(declaration);
    const later = follow.loadedLater(declaration);
    const range = later
      ? rangeOf(later)
      : files
          .find((file) => file.path === from)
          ?.imports.find(
            (each) => each.specifier === specifier && each.names.some((n) => n.local === root.text),
          )?.range;
    const source = fileEntity(from);
    const text = sources.sourceFile(from)?.text;
    if (!range || !source || text === undefined) return;
    const candidates = values.flatMap((value) => targetsOf(value, from));
    report(reason, source.id, text, range, candidates);
  }

  /** Whether a value has no entity, and an exported member stands for what it is read from. */
  const isBorrowed = (value: Value) =>
    'node' in value && value.readFrom !== undefined && ownEntities(value).length === 0;

  /** The names that lead to what an exported member is read from, not to an entity of its own. */
  const standing = new WeakSet<ts.Node>();

  /** The names that lead to what is defined more than once, with all of its definitions. */
  const declaredTwice = new WeakMap<ts.Node, string[]>();

  /** The entity that a name stands for. */
  function findFrom(from: string) {
    /** The one entity of these, which each value gives, noting a name that is defined twice. */
    function onlyOf(name: ts.Node, targets: readonly string[][]) {
      const found = [...new Set(targets.flat())];
      if (targets.some((each) => each.length > 1)) declaredTwice.set(name, found);
      return found.length === 1 ? found[0] : undefined;
    }

    /** `onlyOf` for what `name` leads to, noting a name that only stands for its target. */
    function targetNamed(name: ts.Node, values: readonly Value[]) {
      if (values.some(isBorrowed)) standing.add(name);
      return onlyOf(
        name,
        values.map((value) => targetsOf(value, from)),
      );
    }

    /** What the compiler knows from types, for a name that our own following does not reach. */
    function typed(name: ts.Node, asType: boolean) {
      const symbol = sources.checker.getSymbolAtLocation(name);
      if (!symbol || symbol.flags & ts.SymbolFlags.Alias) return undefined;
      const declarations = declarationsFor(symbol.declarations ?? [], name, asType);
      return targetNamed(
        name,
        declarations.map((node) => ({ node })),
      );
    }

    return (name: ts.Node, asType: boolean): string | undefined => {
      if (ts.isImportTypeNode(name)) {
        const found = importedType(from, name);
        return Array.isArray(found) ? onlyOf(name, found.map(entitiesAt)) : undefined;
      }
      // A module that is named, as in `lazy(() => import('m'))`, stands for its default export.
      if (ts.isStringLiteralLike(name)) {
        const target = scriptOf(from, name.text);
        const found = target === undefined ? undefined : follow.lookup(target, 'default', false);
        return found && found !== 'opaque' ? targetNamed(name, found.values) : undefined;
      }
      if (isRequire(name)) {
        const value = follow.evaluate(name);
        return value && targetNamed(name, [value]);
      }
      if (!ts.isIdentifier(name) && !ts.isPrivateIdentifier(name)) return undefined;
      const parent = name.parent;
      const owner =
        ts.isPropertyAccessExpression(parent) && parent.name === name
          ? parent.expression
          : ts.isQualifiedName(parent) && parent.right === name
            ? parent.left
            : undefined;
      if (owner === undefined) {
        return ts.isIdentifier(name) ? targetNamed(name, follow.named(name, asType)) : undefined;
      }
      // Nothing that is read from a global is linked, whatever type the compiler gives it.
      if (startsAtGlobal(owner) || follow.leadsNowhere(owner)) return undefined;
      if (ts.isExpression(owner) && eitherOf(owner, name.text, from)) return undefined;
      const held = ts.isIdentifier(owner)
        ? follow.named(owner, asType ? undefined : false)[0]
        : ts.isQualifiedName(owner)
          ? undefined
          : follow.evaluate(owner as ts.Expression);
      const base = held && follow.opened(held);
      if (base && 'module' in base) {
        // A module's names are only those that it exports: the compiler is not asked.
        const found = follow.lookup(base.module, name.text, asType);
        if (found === 'opaque') return undefined;
        if (found.conflict) reportMember(from, owner, 'ambiguous', found.values);
        else if (found.values.length === 0) {
          // A name that is only a type, or only a value, is there all the same.
          const any = follow.lookup(base.module, name.text);
          // What every object has, and what is only written, is not asked of the module.
          if (any !== 'opaque' && any.values.length === 0 && !isInherited(name) && !isSet(name)) {
            reportMember(from, owner, 'unknown-export', []);
          }
        }
        return found.conflict ? undefined : targetNamed(name, found.values);
      }
      if (base && isEither(base, name.text)) {
        const found = follow.step(base, name.text);
        reportMember(from, owner, 'ambiguous', found === 'opaque' ? [] : found.values);
        return undefined;
      }
      // What sets a property uses the object, not what the property is set to.
      const set = base && follow.assignedTo(base, name.text, tests.has(from));
      if (set) return set.length === 1 && !isSet(name) ? targetNamed(name, set) : undefined;
      const value = base && follow.member(base, name.text);
      // A property that holds one, of an object with an entity, is a use of that object.
      if (base && value && isBorrowed(value)) {
        const known = typed(name, asType);
        if (known !== undefined || ownEntities(base).length > 0) return known;
      }
      const target = value && targetNamed(name, [value]);
      return target ?? (declaredTwice.has(name) ? undefined : typed(name, asType));
    };
  }

  const unresolved = new Map<string, UnresolvedReference>();
  function report(
    reason: string,
    sourceId: string,
    text: string,
    range: Range,
    candidates: string[],
  ) {
    const reference = {
      sourceId,
      expression: shorten(textReader(text)(range)),
      reason,
      range,
      candidateTargetIds: [...new Set(candidates)].sort(),
    };
    unresolved.set(JSON.stringify(reference), reference);
  }

  /**
   * A module that is not found, and a name that a module does not have, are reported once, at the
   * import.
   */
  function checkImports({ path, imports: records }: (typeof files)[number]) {
    const file = sources.sourceFile(path);
    const source = fileEntity(path);
    if (!file || !source) return;
    const text = file.text;
    for (const { specifier, names, range } of records) {
      if (specifier === undefined) {
        report('computed-module', source.id, text, range, []);
        continue;
      }
      const module = moduleOf(path, specifier);
      if (module.kind === 'unresolved') {
        const candidates = module.candidates.flatMap((c) => fileEntity(c)?.id ?? []);
        report(module.reason, source.id, text, range, candidates);
      }
      if (module.kind !== 'script') continue;
      const target = module.path;
      for (const { imported, members = [] } of names) {
        if (imported === '*' && members.length === 0) {
          // The module itself can be several things: only those with an entity are candidates.
          const wholes = follow.wholesOf(target);
          const candidates = wholes.flatMap((v) => targetsOf(v, path));
          // One that is defined twice is reported where it is used.
          if (wholes.length > 1 && candidates.length > 1)
            report('ambiguous', source.id, text, range, candidates);
        }
        let value: Value | undefined = follow.wholeOf(target);
        for (const name of imported === '*' ? members : [imported, ...members]) {
          if (value === undefined) break;
          // The first name of an `import` is looked up in the module, whatever it assigns.
          const found: Found =
            name === imported && imported !== '*'
              ? follow.lookup(target, name)
              : follow.step(value, name);
          if (found === 'opaque') break;
          if (found.conflict) {
            report(
              'ambiguous',
              source.id,
              text,
              range,
              found.values.flatMap((v) => targetsOf(v, path)),
            );
          } else if (found.values.length === 0) {
            report('unknown-export', source.id, text, range, []);
          }
          value = found.conflict ? undefined : found.values[0];
        }
      }
    }
  }

  /** Runs what is done for one file, and notes the file when it overflows the stack. */
  let overflowed = false;
  function attempt(path: string, run: () => void) {
    try {
      run();
    } catch (error) {
      // After an overflow the compiler can fail in other ways too.
      if (!(error instanceof RangeError) && !overflowed) throw error;
      overflowed = true;
      dropped.add(path);
    }
  }

  for (const file of files) attempt(file.path, () => checkImports(file));

  const classify = callClassifier({
    ...sources,
    resolve: scriptOf,
    moduleOf,
    named: (name) => follow.named(name, false),
    evaluate: follow.evaluate,
    opened: follow.opened,
    loadedLater: follow.loadedLater,
    isEither,
    leadsOut: follow.leadsOut,
    targetsOf,
    eitherOf,
    entities: parsed.entities,
  });
  let externalCallCount = 0;

  /**
   * Links a class component to each of its own methods, and any other class to its own constructor
   * (decision 0005), so that impact on them reaches what uses the class.
   */
  function linkMembers(file: ts.SourceFile) {
    for (const declared of classesIn(file)) {
      const owner = namedBy(declared)
        .map((place) => byId.get(entityOf(place) ?? ''))
        .find((entity) => entity?.kind === 'class' || entity?.kind === 'component');
      if (!owner) continue;
      for (const member of declared.members) {
        // The compiler takes a static method of this name for a constructor too.
        const constructs =
          ts.isConstructorDeclaration(member) &&
          !member.modifiers?.some((each) => each.kind === ts.SyntaxKind.StaticKeyword);
        if (owner.kind === 'class' && !constructs) continue;
        // F03 records a constructor at its name, which modifiers such as `private` come before.
        const name = ts.isConstructorDeclaration(member)
          ? member
              .getChildren(file)
              .find(
                ({ kind }) =>
                  kind === ts.SyntaxKind.ConstructorKeyword || kind === ts.SyntaxKind.StringLiteral,
              )
          : member;
        const method = byId.get((name && entityOf(name)) ?? '');
        if (method?.kind === 'method') {
          link('REFERENCES', 'member', owner.id, method.id, method.range);
        }
      }
    }
  }

  function linkFile(path: string) {
    const file = sources.sourceFile(path);
    if (!file) return;
    linkMembers(file);
    const entities = entitiesOf.get(path) ?? [];
    const find = findFrom(path);
    const explain = explainFrom(path);
    const { uses, unlinked, missing } = usesIn(file, find, explain, entityOf);
    for (const each of unlinked) {
      // What the call is made on is reported already: one call, one report.
      if (onReported(each.callee, find, explain)) continue;
      const outcome = classify(each, path, find);
      if (!outcome) continue;
      if ('external' in outcome) externalCallCount += 1;
      else {
        const range = rangeOf(each.at);
        for (const owner of ownersOf(entities, path, range, true)) {
          report(outcome.reason, owner, file.text, range, outcome.candidates);
        }
      }
    }
    /** The range of a use and the entities that are its sources. */
    const placed = ({ kind, at, declaring }: Omit<(typeof uses)[number], 'targetId'>) => {
      const range = rangeOf(at);
      const declared = declaring && entityOf(declaring);
      // A lazy import is a link from its binding only.
      if (kind === 'lazy-import' && !declared) return { range, owners: [] };
      const called = kind === 'call' || kind === 'new';
      return { range, owners: declared ? [declared] : ownersOf(entities, path, range, called) };
    };

    for (const each of missing) {
      const { range, owners } = placed(each);
      for (const owner of owners) {
        report(each.reason, owner, file.text, range, [...each.candidates]);
      }
    }
    for (const use of uses) {
      const { range, owners } = placed(use);
      // What only stands for its target is referenced, also when it is called or rendered.
      const stands = use.name !== undefined && standing.has(use.name);
      const kind =
        stands && ['call', 'new', 'jsx', 'element'].includes(use.kind) ? 'reference' : use.kind;
      for (const owner of owners) {
        const [type, rule] = edgeOf(kind, byId.get(owner), byId.get(use.targetId), entities);
        link(type, rule, owner, use.targetId, range);
      }
    }
  }

  for (const { path } of files) attempt(path, () => linkFile(path));

  return {
    dependencies,
    unresolvedReferences: [...unresolved.values()],
    externalCallCount,
    limitations: [...read.limitations, ...limitations],
  };
}
