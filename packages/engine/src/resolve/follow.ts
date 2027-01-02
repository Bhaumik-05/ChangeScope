import ts from 'typescript';
import { assignmentsIn, holdsObject, type PropertySet, setsByName } from './assigned.ts';
import { type Exported, isConditional, type ModuleTable, moduleTable } from './exports.ts';
import type { fileTrace, Traced } from './file-trace.ts';
import {
  declaredAlike,
  importedSpecifier,
  loadedModule,
  takesByName,
  unwrap,
  wrappers,
} from './syntax.ts';

/** What a binding leads to: a module taken whole, or a declaration or value that is written. */
export type Value =
  | { module: string }
  /** `assignedIn`: the module whose `module.exports` this is, which can be given more names. */
  | {
      node: ts.Node;
      at?: ts.Node[];
      instance?: boolean;
      assignedIn?: string;
      /** For an exported member, what it is read from, nearest first. */
      readFrom?: Value[];
    };

/**
 * What a module has under a name. No values: the module does not export it. `opaque`: it may,
 * through something that is not looked into. `conflict`: several `export *` give it.
 */
export type Found = { values: Value[]; conflict?: boolean } | 'opaque';

export interface Following {
  /** Records the files that are followed into. What is kept for later keeps its files too. */
  trace: ReturnType<typeof fileTrace>;
  checker: ts.TypeChecker;
  /** Every script file, in a fixed order. */
  paths: readonly string[];
  sourceFile(path: string): ts.SourceFile | undefined;
  pathOf(file: ts.SourceFile): string | undefined;
  /** The script file that a specifier names, or nothing. */
  resolve(from: string, specifier: string): string | undefined;
  /** Whether a specifier names a package from outside the repository, or a built-in module. */
  isExternal(from: string, specifier: string): boolean;
  /** Whether a file has the role `test`: what it sets counts only for uses in tests. */
  isTest(path: string): boolean;
}

/** A name can stand for a type, a value or both. */
export function means(declaration: ts.Declaration, asType: boolean | undefined): boolean {
  if (asType === undefined) return true;
  const onlyType = ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration);
  if (!asType) return !onlyType;
  if (ts.isVariableDeclaration(declaration) || ts.isFunctionDeclaration(declaration)) return false;
  return true;
}

/** Written in `declare global`, or in a declaration file that is not a module. */
function inGlobalScope(declaration: ts.Declaration): boolean {
  const augments = ts.findAncestor(
    declaration,
    (node) => ts.isModuleDeclaration(node) && !!(node.flags & ts.NodeFlags.GlobalAugmentation),
  );
  if (augments) return true;
  const file = declaration.getSourceFile();
  return file.isDeclarationFile && !ts.isExternalModule(file);
}

/**
 * Whether a name of a file has no binding there: only the compiler's libraries declare it, or
 * another file declares it for every file. Such a name is external (F04 spec, "Joining a binding").
 */
export function isGlobalName(
  symbol: ts.Symbol,
  use: ts.SourceFile,
  pathOf: Following['pathOf'],
): boolean {
  // `globalThis` has no declaration at all.
  return (symbol.declarations ?? []).every((declaration) => {
    const file = declaration.getSourceFile();
    return pathOf(file) === undefined || (file !== use && inGlobalScope(declaration));
  });
}

const absent: Found = { values: [] };

/** What `make` gives, made when it is first asked for. */
function once<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
}

/**
 * Follows imports, exports, `require` and the members of what they lead to, without running
 * anything. The compiler is used only for the names of one file.
 */
export function follower(following: Following) {
  const { checker, paths, sourceFile, pathOf, resolve, isExternal, isTest, trace } = following;
  const tables = new Map<string, ModuleTable>();
  /** The declarations and lookups that are being followed, so that a cycle ends. */
  const open = new Set<unknown>();

  function guarded<T>(key: unknown, otherwise: T, follow: () => T): T {
    if (open.has(key)) return otherwise;
    open.add(key);
    try {
      return follow();
    } finally {
      open.delete(key);
    }
  }

  function tableOf(path: string): ModuleTable | undefined {
    const file = sourceFile(path);
    if (!file) return undefined;
    const table = tables.get(path) ?? moduleTable(file);
    tables.set(path, table);
    return table;
  }

  const one = (value: Value | undefined): Value[] => (value ? [value] : []);

  /**
   * The values that are not the same declaration or module. Those that are declared alike are one
   * value: they are overloads, or each use of them is reported.
   */
  function distinct(values: readonly Value[]): Value[] {
    const found = new Map<unknown, Value>();
    for (const value of values) {
      if ('module' in value) found.set(value.module, value);
      else found.set(declaredAlike(value.node)[0], value);
    }
    return [...found.values()];
  }

  /** What a module can assign to `module.exports`: several when it does so in blocks. */
  function wholesOf(path: string): Value[] {
    const wholes = tableOf(path)?.wholes ?? [];
    return guarded(wholes, [], () => {
      const values = wholes.flatMap((whole) => exportedValues(path, whole, false).slice(0, 1));
      return distinct(values).map((v) => ('node' in v ? { ...v, assignedIn: path } : v));
    });
  }

  /** Where an export is set. */
  const start = (exported: Exported) => ('value' in exported && exported.at.at(-1)?.pos) || 0;

  /** Whether a module has exports that it only replaces in a block, which may not run. */
  function canKeepNames({ named: names, wholes }: ModuleTable): boolean {
    const [first] = wholes;
    if (!first || !wholes.every(isConditional)) return false;
    return [...names.values()].flat().some((each) => 'value' in each && start(each) < start(first));
  }

  /**
   * What `require` of a module gives: what it assigns to `module.exports`, else the module, whose
   * names are also asked for when it can be several things.
   */
  function wholeOf(path: string): Value | undefined {
    const table = tableOf(path);
    if (!table?.wholes.length || canKeepNames(table)) return { module: path };
    const values = wholesOf(path);
    return values.length > 1 ? { module: path } : values[0];
  }

  /**
   * What `module.exports.x = …` gives, after `module.exports` is assigned, to what that is. Several
   * values when it is set in a block, which may not run; none when nothing is added.
   */
  function added(value: Extract<Value, { node: ts.Node }>, name: string): Value[] {
    const { assignedIn: path, ...base } = value;
    const table = path === undefined ? undefined : tableOf(path);
    const whole = table?.wholes[0];
    if (path === undefined || !table || !whole || !('value' in whole)) return [];
    const later = (table.named.get(name) ?? []).filter(
      (each) => 'value' in each && start(each) > start(whole),
    );
    if (later.length === 0) return [];
    // What is added can be what another module adds, which can lead back here.
    const values = guarded(`added ${path} ${name}`, [], () =>
      later.flatMap((each) => exportedValues(path, each, false)),
    );
    if (!later.some(isConditional)) return values.slice(0, 1);
    return distinct(later.every(isConditional) ? [...values, ...one(member(base, name))] : values);
  }

  function exportedValues(path: string, exported: Exported, asType?: boolean): Value[] {
    if ('local' in exported) return named(exported.local, asType);
    if ('declaration' in exported) {
      return means(exported.declaration, asType) ? [{ node: exported.declaration }] : [];
    }
    if ('value' in exported) return one(exportedValue(exported.value, exported.at));
    const target = resolve(path, exported.from);
    if (target === undefined) return [];
    if (exported.name === undefined) return one({ module: target });
    const found = lookup(target, exported.name, asType);
    return found === 'opaque' ? [] : found.values;
  }

  /**
   * The value of an export. A member, as in `export default slice.reducer`, also carries what it is
   * read from, which the export stands for when the member leads to no entity.
   */
  function exportedValue(expression: ts.Expression, at: ts.Node[]): Value | undefined {
    const value = evaluate(expression, at);
    const written = unwrap(expression);
    const readFrom: Value[] = [];
    let owner: ts.Expression = written;
    while (ts.isPropertyAccessExpression(owner)) {
      owner = unwrap(owner.expression);
      const held = evaluate(owner);
      if (held && 'node' in held) readFrom.push(held);
    }
    if (readFrom.length === 0 || (value && 'module' in value)) return value;
    return { ...(value ?? { node: written }), readFrom };
  }

  /** What a module has under `name`. */
  function lookup(path: string, name: string, asType?: boolean): Found {
    return guarded(`${path} ${name} ${asType}`, absent, (): Found => {
      const table = tableOf(path);
      if (!table) return 'opaque';
      const own = table.named.get(name);
      const unsure = [...(own ?? []), ...table.wholes].some(isConditional);
      if (own && !(unsure && table.wholes.length > 0)) {
        const values: Value[] = [];
        for (const exported of own) {
          if (!('from' in exported) || exported.name === undefined) {
            values.push(...exportedValues(path, exported, asType));
            continue;
          }
          const target = resolve(path, exported.from);
          const passed = target === undefined ? undefined : lookup(target, exported.name, asType);
          // A clash of the module that a name is passed on from is still a clash here.
          if (passed && passed !== 'opaque' && passed.conflict) return passed;
          if (passed && passed !== 'opaque') values.push(...passed.values);
        }
        if (unsure) return merged([{ values }]);
        return values.length > 0 ? { values } : 'opaque';
      }
      if (table.wholes.length > 0) {
        const found = wholesOf(path).map((whole) =>
          name === 'default' ? { values: [whole] } : step(whole, name, asType),
        );
        if (own) found.push({ values: own.flatMap((each) => exportedValues(path, each, asType)) });
        return found.length > 1 ? merged(found) : (found[0] ?? 'opaque');
      }
      // `export *` never passes on a default export.
      return name === 'default' ? absent : starred(path, table.stars, name, asType);
    });
  }

  function starred(path: string, stars: string[], name: string, asType?: boolean): Found {
    return merged(
      stars.map((specifier) => {
        const target = resolve(path, specifier);
        return target === undefined ? 'opaque' : lookup(target, name, asType);
      }),
    );
  }

  /** What a name is when any of these can give it. */
  function merged(all: readonly Found[]): Found {
    const values: Value[] = [];
    for (const found of all) {
      if (found === 'opaque') continue;
      if (found.conflict) return found;
      values.push(...found.values);
    }
    if (values.length === 0 && all.includes('opaque')) return 'opaque';
    const each = distinct(values);
    return { values: each, conflict: each.length > 1 };
  }

  /** A member of a value, telling apart what is not there from what cannot be seen. */
  function step(value: Value, name: string, asType?: boolean): Found {
    if ('module' in value) return lookup(value.module, name, asType);
    const several = added(value, name);
    if (several.length > 1) return { values: several, conflict: true };
    const found = member(value, name);
    if (found) return { values: [found] };
    const node = 'node' in value ? value.node : undefined;
    const complete =
      node && ts.isObjectLiteralExpression(node) && !node.properties.some(ts.isSpreadAssignment);
    return complete ? absent : 'opaque';
  }

  /** The value that an expression stands for, when it can be read from the code. */
  function evaluate(expression: ts.Expression, at: ts.Node[] = []): Value | undefined {
    const written = unwrap(expression);
    const specifier = loadedModule(written);
    if (specifier !== undefined) {
      const target = resolve(pathOf(written.getSourceFile()) ?? '', specifier);
      return target === undefined ? undefined : wholeOf(target);
    }
    if (ts.isIdentifier(written)) return named(written, false)[0];
    if (ts.isPropertyAccessExpression(written)) {
      const base = evaluate(written.expression);
      return base && member(base, written.name.text);
    }
    if (written.kind === ts.SyntaxKind.ThisKeyword) return instanceOf(written);
    if (written.kind === ts.SyntaxKind.SuperKeyword) {
      const own = instanceOf(written);
      const base = own && baseOf(own.node as ts.ClassLikeDeclaration);
      return base && { ...base, instance: own.instance };
    }
    if (ts.isCallExpression(written)) {
      // `memo(forwardRef(Page))` is `Page`. What any other call gives is not its argument.
      let inner: ts.Expression | undefined = written;
      while (inner && ts.isCallExpression(inner) && wrappers.has(inner.expression.getText())) {
        inner = inner.arguments[0];
      }
      const wrapped = inner && ts.isIdentifier(inner) ? named(inner, false)[0] : undefined;
      if (wrapped) return wrapped;
    }
    const own =
      ts.isFunctionExpression(written) || ts.isClassExpression(written) ? written.name : undefined;
    return { node: written, at: own ? [...at, own] : at };
  }

  /** What `this` is at a node: the class around it, or an instance of it. */
  function instanceOf(node: ts.Node): { node: ts.Node; instance: boolean } | undefined {
    // The nearest function that has a `this` of its own: an arrow function has none.
    const member = ts.findAncestor(
      node,
      (n) =>
        (ts.isClassElement(n) && ts.isClassLike(n.parent)) ||
        (ts.isFunctionLike(n) && !ts.isArrowFunction(n)),
    );
    if (!member || !ts.isClassLike(member.parent) || !ts.isClassElement(member)) return undefined;
    const isStatic = !!(
      ts.getCombinedModifierFlags(member as ts.ClassElement) & ts.ModifierFlags.Static
    );
    return { node: member.parent, instance: !isStatic };
  }

  /**
   * The symbol of what a name refers to. In `{ f }` and in `export { f }` the compiler would give
   * the property or the export that the name also writes.
   */
  function symbolOf(name: ts.Identifier): ts.Symbol | undefined {
    const { parent } = name;
    if (ts.isShorthandPropertyAssignment(parent)) {
      return checker.getShorthandAssignmentValueSymbol(parent);
    }
    return ts.isExportSpecifier(parent)
      ? checker.getExportSpecifierLocalTargetSymbol(parent)
      : checker.getSymbolAtLocation(name);
  }

  /** The declarations or values that a name of a file stands for. */
  function named(name: ts.Identifier, asType?: boolean): Value[] {
    const symbol = symbolOf(name);
    const declarations = symbol?.declarations ?? [];
    const [first] = declarations;
    if (!symbol || !first || isGlobalName(symbol, name.getSourceFile(), pathOf)) return [];
    return guarded(first, [], () => {
      const imported = importedBy(first, asType);
      if (imported) return imported;
      const known = declaredAs.get(symbol) ?? new Map<boolean | undefined, Value[]>();
      declaredAs.set(symbol, known);
      const values =
        known.get(asType) ??
        declarations
          .filter((d) => !ts.isSourceFile(d) && means(d, asType))
          .map((node): Value => ({ node }));
      known.set(asType, values);
      return values;
    });
  }

  /**
   * What each symbol is declared as, for a type, a value or either. Each `C.run = …` is one more
   * declaration of `C`, so going through them for every use would take the square of the time.
   */
  const declaredAs = new Map<ts.Symbol, Map<boolean | undefined, Value[]>>();

  /** What a declaration takes from another module; nothing when it takes from none. */
  function importedBy(declaration: ts.Declaration, asType?: boolean): Value[] | undefined {
    const from = pathOf(declaration.getSourceFile()) ?? '';
    const take = (specifier: ts.Expression | undefined, name?: string): Value[] => {
      if (!specifier || !ts.isStringLiteralLike(specifier)) return [];
      const target = resolve(from, specifier.text);
      if (target === undefined) return [];
      if (name === undefined) return one(wholeOf(target));
      const found = lookup(target, name, asType);
      return found === 'opaque' || found.conflict ? [] : found.values;
    };

    if (ts.isImportSpecifier(declaration)) {
      const { name, propertyName, parent } = declaration;
      return take(parent.parent.parent.moduleSpecifier, (propertyName ?? name).text);
    }
    if (ts.isImportClause(declaration)) {
      return take(declaration.parent.moduleSpecifier, 'default');
    }
    if (ts.isNamespaceImport(declaration)) {
      return take(declaration.parent.parent.moduleSpecifier);
    }
    if (ts.isImportEqualsDeclaration(declaration)) {
      const reference = declaration.moduleReference;
      return ts.isExternalModuleReference(reference) ? take(reference.expression) : undefined;
    }
    // `const a = require('m')`, `const { a: { b } } = require('m').c`
    const path: string[] = [];
    let node: ts.Node = declaration;
    while (ts.isBindingElement(node)) {
      const key = node.propertyName ?? node.name;
      if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) return undefined;
      path.unshift(key.text);
      node = node.parent.parent;
    }
    if (!ts.isVariableDeclaration(node) || !node.initializer) return undefined;
    let loaded = unwrap(node.initializer);
    while (ts.isPropertyAccessExpression(loaded)) loaded = unwrap(loaded.expression);
    if (loadedModule(loaded) === undefined) {
      return path.length > 0 && takesByName(declaration)
        ? destructured(loaded, node.initializer, path)
        : undefined;
    }
    // What a rest or array element holds is not what has its name; `member` reads a rest.
    if (!takesByName(declaration)) return undefined;
    let value = evaluate(node.initializer);
    for (const name of path) value = value && member(value, name);
    return one(value);
  }

  /**
   * What `const { a } = api` takes, when `api` is imported and `a` leads to a module or to a
   * declaration of the project. Otherwise nothing: the binding is what it is.
   */
  function destructured(
    root: ts.Expression,
    initializer: ts.Expression,
    path: string[],
  ): Value[] | undefined {
    const bound = ts.isIdentifier(root) ? symbolOf(root)?.declarations?.[0] : undefined;
    if (!bound || importedSpecifier(bound) === undefined) return undefined;
    let value = evaluate(initializer);
    for (const name of path) value = value && member(value, name);
    if (!value) return undefined;
    if ('module' in value) return [value];
    const { node } = value;
    // A property or field that holds a plain value has no entity: the binding is linked instead.
    const holds =
      ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)
        ? node.initializer && unwrap(node.initializer)
        : node;
    const declared =
      !!holds &&
      (ts.isVariableDeclaration(holds) || ts.isFunctionLike(holds) || ts.isClassLike(holds));
    return declared ? [value] : undefined;
  }

  function baseOf(declaration: ts.ClassLikeDeclaration): { node: ts.Node } | undefined {
    const clause = declaration.heritageClauses?.find(
      (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
    );
    const written = clause?.types[0]?.expression;
    const base = written && evaluate(written);
    return base && 'node' in base && ts.isClassLike(base.node) ? { node: base.node } : undefined;
  }

  /** A member of a class or of what it extends; `statics` for a member of the class itself. */
  function classMember(
    declaration: ts.ClassLikeDeclaration,
    name: string,
    statics: boolean,
  ): Value | undefined {
    return guarded(
      `${name} ${statics} ${declaration.pos} ${pathOf(declaration.getSourceFile())}`,
      undefined,
      () => {
        const matches = declaration.members.filter(
          (m) =>
            m.name !== undefined &&
            (ts.isIdentifier(m.name) ||
              ts.isPrivateIdentifier(m.name) ||
              ts.isStringLiteral(m.name)) &&
            m.name.text === name &&
            !!(ts.getCombinedModifierFlags(m) & ts.ModifierFlags.Static) === statics,
        );
        // A getter and a setter are two entities: the compiler tells which one is meant.
        if (matches.some(ts.isGetAccessor) && matches.some(ts.isSetAccessor)) return undefined;
        const own = matches.find((m) => 'body' in m && m.body !== undefined) ?? matches[0];
        if (own) return { node: own };
        const base = baseOf(declaration);
        return base && classMember(base.node as ts.ClassLikeDeclaration, name, statics);
      },
    );
  }

  /** The `a = …` of every file: an imported object can have its properties set where it is used. */
  const written = once(() => assignmentsIn(paths.flatMap((path) => sourceFile(path) ?? [])));
  const sets = once(() => setsByName(written()));

  /** Whether another file sets a property of the object that `node` declares, which it imports. */
  function setsElsewhere({ owner }: PropertySet, node: ts.Node): boolean {
    if (owner.getSourceFile() === node.getSourceFile()) return false;
    let root = owner;
    while (ts.isPropertyAccessExpression(root)) root = unwrap(root.expression);
    const declared = ts.isIdentifier(root) ? symbolOf(root)?.declarations?.[0] : undefined;
    if (!declared || importedSpecifier(declared) === undefined) return false;
    const value = evaluate(owner);
    return !!value && 'node' in value && value.node === node;
  }

  /**
   * What `x.name = …` gives an object `const x = {}`, when a statement of its own file sets it. The
   * last such statement counts. Several values when the property is also set in a block or function
   * that may run after it, or by another file; none when `x` is given another value. What a test
   * sets counts only `forTest`.
   */
  function assignedTo(value: Value, name: string, forTest: boolean): Value[] | undefined {
    if ('module' in value || !holdsObject(value.node)) return undefined;
    const all = sets().properties.get(name);
    if (!all || added(value, name).length > 0) return undefined;
    const key = `${name} ${forTest}`;
    const known = setOn.get(value.node);
    const held = known?.get(key);
    if (held) {
      trace.note(held.files);
      return held.value;
    }
    // What is found while something else is being followed can be cut short by a cycle.
    const whole = open.size === 0;
    const { node } = value;
    const found = trace.during(() => assignedIn(all, node, name, forTest));
    if (whole) setOn.set(value.node, (known ?? new Map()).set(key, found));
    return found.value;
  }

  /** Whether code outside tests sets a property of the object that `node` declares or is. */
  function isMemberSet(node: ts.Node, name: string): boolean {
    return (sets().properties.get(name) ?? []).some((each) => {
      if (inTest(each.value)) return false;
      const value = evaluate(each.owner);
      return !!value && 'node' in value && value.node === node;
    });
  }

  /**
   * The value of the field `name` of the class around `self`, a `this`, when the class sets it
   * once: in its declaration or in the constructor.
   */
  function fieldOf(self: ts.Node, name: string): ts.Expression | undefined {
    const own = instanceOf(self);
    if (!own?.instance || !ts.isClassLike(own.node)) return undefined;
    const found = own.node.members.flatMap((member) =>
      ts.isPropertyDeclaration(member) && member.initializer && member.name.getText() === name
        ? [member.initializer]
        : [],
    );
    for (const { owner, value } of sets().properties.get(name) ?? []) {
      const at = unwrap(owner);
      if (at.kind !== ts.SyntaxKind.ThisKeyword || instanceOf(at)?.node !== own.node) continue;
      const method = ts.findAncestor(at, ts.isClassElement);
      if (!method || !ts.isConstructorDeclaration(method)) return undefined;
      found.push(value);
    }
    return found.length === 1 ? found[0] : undefined;
  }

  /** What has been found for each object, by the name and whether it is for a test. */
  const setOn = new Map<ts.Node, Map<string, Traced<Value[] | undefined>>>();

  function assignedIn(
    all: readonly PropertySet[],
    node: ts.VariableDeclaration,
    name: string,
    forTest: boolean,
  ): Value[] | undefined {
    const symbol = variableOf(node);
    const isOwn = (each: ts.Expression) =>
      ts.isIdentifier(each) &&
      each.getSourceFile() === node.getSourceFile() &&
      symbolOf(each) === symbol;
    const own = all.filter(({ owner }) => isOwn(owner));
    const last = own
      .filter(({ when }) => when === 'for-good')
      .sort((a, b) => a.name.pos - b.name.pos)
      .at(-1);
    if (!last) return undefined;
    if (sets().variables.get(node.name.getText())?.some(isOwn)) return [];
    return guarded(`set ${name} ${node.pos} ${pathOf(node.getSourceFile())}`, [], () => {
      const others = all.filter((each) => {
        if (!forTest && inTest(each.value)) return false;
        if (!own.includes(each)) return setsElsewhere(each, node);
        return each.when === 'function' || (each.when === 'block' && each.name.pos > last.name.pos);
      });
      return distinct(
        [last, ...others].map((set) => evaluate(set.value, [set.name]) ?? { node: set.value }),
      );
    });
  }

  /** The member of a value, when what it holds can be read from the code. */
  function member(value: Value, name: string): Value | undefined {
    if ('module' in value) {
      const found = lookup(value.module, name, false);
      return found === 'opaque' || found.conflict ? undefined : found.values[0];
    }
    const { node } = value;
    const more = added(value, name);
    if (more.length > 0) return more.length === 1 ? more[0] : undefined;
    const set = assignedTo(value, name, inTest(node));
    if (set) return set.length === 1 ? set[0] : undefined;
    const loaded = opened(value);
    if (loaded !== value) return member(loaded, name);
    return guarded(node, undefined, () => {
      if (ts.isClassLike(node)) return classMember(node, name, !value.instance);
      // Only an exported value has places where it is recorded.
      if (ts.isObjectLiteralExpression(node)) return property(node, name, !!value.at?.length);
      if (ts.isNewExpression(node)) {
        const made = evaluate(node.expression);
        return made && 'node' in made && ts.isClassLike(made.node)
          ? classMember(made.node, name, false)
          : undefined;
      }
      // `...rest` has what the pattern does not take by name.
      if (ts.isBindingElement(node)) {
        const pattern = node.parent;
        const declared = pattern.parent;
        if (!ts.isObjectBindingPattern(pattern)) return undefined;
        // `const { users } = api` is still `users`, and has the members of what it takes.
        if (!node.dotDotDotToken) {
          const key = node.propertyName ?? node.name;
          const constant = !!(ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const);
          if (!constant || node.initializer || !ts.isIdentifier(key)) return undefined;
          const whole = ts.isBindingElement(declared)
            ? { node: declared }
            : declared.initializer && evaluate(declared.initializer);
          const held = whole && member(whole, key.text);
          return held && member(held, name);
        }
        const taken = pattern.elements.some((element) => {
          const key = element.propertyName ?? element.name;
          return element !== node && ts.isIdentifier(key) && key.text === name;
        });
        if (taken || !ts.isVariableDeclaration(declared) || !declared.initializer) {
          return undefined;
        }
        const whole = evaluate(declared.initializer);
        return whole && member(whole, name);
      }
      // What a declared type says is left to the compiler, which knows what the type allows.
      if (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) {
        const settled =
          ts.isPropertyDeclaration(node) || !!(ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const);
        if (node.type || !node.initializer || !settled) return undefined;
        const held = evaluate(node.initializer);
        return held && member(held, name);
      }
      if (ts.isPropertyAssignment(node)) {
        const held = evaluate(node.initializer);
        return held && member(held, name);
      }
      return undefined;
    });
  }

  /** `exported`: a member that the property holds also carries what it is read from. */
  function property(
    object: ts.ObjectLiteralExpression,
    name: string,
    exported: boolean,
  ): Value | undefined {
    const isOwn = (each: ts.ObjectLiteralElementLike) =>
      !!each.name && 'text' in each.name && each.name.text === name;
    let own = object.properties.findIndex(isOwn);
    // Of a getter and a setter, neither takes the place of the other.
    const first = object.properties[own];
    if (first && !ts.isAccessor(first)) own = object.properties.findLastIndex(isOwn);
    // Of what gives the name, the last counts: a later spread, not an earlier one.
    for (const each of object.properties.slice(own + 1).reverse()) {
      if (!ts.isSpreadAssignment(each)) continue;
      const spread = evaluate(each.expression);
      const found = spread && member(spread, name);
      if (found) return found;
    }
    const each = object.properties[own];
    if (each?.name) {
      if (ts.isShorthandPropertyAssignment(each)) return named(each.name as ts.Identifier)[0];
      if (!ts.isPropertyAssignment(each)) return { node: each };
      // A function written here is the property's own entity.
      const value = (exported ? exportedValue : evaluate)(each.initializer, [each.name]);
      if (value && 'node' in value && value.node === unwrap(each.initializer)) {
        const { readFrom } = value;
        return { node: each, at: [each.name], ...(readFrom && { readFrom }) };
      }
      return value;
    }
    return undefined;
  }

  /** The `require('m')` or `require('m').a` that `let x;` is given later, when it is all it is given. */
  function givenLater(declaration: ts.Node | undefined): ts.Expression | undefined {
    if (!declaration || !ts.isVariableDeclaration(declaration)) return undefined;
    if (declaration.initializer || !ts.isVariableStatement(declaration.parent.parent)) {
      return undefined;
    }
    const symbol = variableOf(declaration);
    if (!symbol) return undefined;
    const [given, another] = setTo(symbol, inTest(declaration)) ?? [];
    return given && !another && loadOf(given) ? given : undefined;
  }

  /** The `require('m')` that a chain of members such as `require('m').a` starts at. */
  function loadOf(expression: ts.Expression): ts.Expression | undefined {
    let root = unwrap(expression);
    while (ts.isPropertyAccessExpression(root)) root = unwrap(root.expression);
    return loadedModule(root) === undefined ? undefined : root;
  }

  /** The `require('m')` that a variable is given after its declaration. */
  function loadedLater(declaration: ts.Node | undefined): ts.Expression | undefined {
    const given = givenLater(declaration);
    return given && loadOf(given);
  }

  /** What a variable holds that is given a module after its declaration; any other value as it is. */
  function opened(value: Value): Value {
    const given = 'node' in value ? givenLater(value.node) : undefined;
    return (given && evaluate(given)) ?? value;
  }

  /** What each variable or property is set to after its declaration. */
  let assigned: Map<ts.Symbol, ts.Expression[]> | undefined;

  /** The symbol of a declared variable, whichever of its names it is reached by. */
  function variableOf(declaration: ts.Node | undefined): ts.Symbol | undefined {
    if (!declaration || !ts.isVariableDeclaration(declaration)) return undefined;
    return ts.isIdentifier(declaration.name)
      ? checker.getSymbolAtLocation(declaration.name)
      : undefined;
  }

  /** The symbol of a variable or a property, also of one that another file declares. */
  function holderOf(written: ts.Expression): ts.Symbol | undefined {
    if (ts.isIdentifier(written)) {
      const [value] = named(written, false);
      const declared = value && 'node' in value ? variableOf(value.node) : undefined;
      return declared ?? symbolOf(written);
    }
    if (!ts.isPropertyAccessExpression(written)) return undefined;
    const symbol = checker.getSymbolAtLocation(written.name);
    return variableOf(symbol?.valueDeclaration) ?? symbol;
  }

  /** What every file sets, by what it is set to. */
  function assignments(): Map<ts.Symbol, ts.Expression[]> {
    if (assigned) return assigned;
    const found = new Map<ts.Symbol, ts.Expression[]>();
    for (const { left, right } of written()) {
      const symbol = holderOf(left);
      if (!symbol) continue;
      const held = found.get(symbol);
      if (held) held.push(right);
      else found.set(symbol, [right]);
    }
    assigned = found;
    return found;
  }

  /** Whether a variable is given another value after its declaration. */
  function isSetAgain(
    declaration: ts.VariableDeclaration | ts.BindingElement | ts.ParameterDeclaration,
  ): boolean {
    if (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) return false;
    const { name } = declaration;
    const symbol = ts.isIdentifier(name) ? checker.getSymbolAtLocation(name) : undefined;
    return !symbol || assignments().has(symbol);
  }

  const inTest = (node: ts.Node) => isTest(pathOf(node.getSourceFile()) ?? '');

  /** What has been found for uses in tests, and for all others. */
  const byRole = <T>() => ({ test: new Map<ts.Symbol, T>(), other: new Map<ts.Symbol, T>() });
  const settings = byRole<ts.Expression[] | undefined>();

  /**
   * What an untyped variable or property is set to; nothing for any other symbol, and for one that a
   * declared type describes, which is left to the compiler. What a test sets, such as a mock, counts
   * only for a use `forTest`.
   */
  function setTo(symbol: ts.Symbol, forTest: boolean): ts.Expression[] | undefined {
    const known = settings[forTest ? 'test' : 'other'];
    if (known.has(symbol)) return known.get(symbol);
    const declarations = symbol.declarations ?? [];
    const set: ts.Expression[] = [];
    let untyped = true;
    for (const declaration of declarations) {
      // In JavaScript, `this.x = …` declares the field.
      if (ts.isBinaryExpression(declaration) || ts.isPropertyAccessExpression(declaration)) {
        continue;
      }
      if (ts.isPropertyAssignment(declaration)) set.push(declaration.initializer);
      else if (
        !(ts.isVariableDeclaration(declaration) || ts.isPropertyDeclaration(declaration)) ||
        declaration.type
      ) {
        untyped = false;
      } else if (declaration.initializer) set.push(declaration.initializer);
    }
    for (const each of assignments().get(symbol) ?? []) {
      if (forTest || !inTest(each)) set.push(each);
    }
    const result = untyped && set.length > 0 ? set : undefined;
    known.set(symbol, result);
    return result;
  }

  /**
   * The expressions that a value can have been written as: the branches of a choice, and all that
   * an untyped variable or field is set to. A list, not recursion, and each is read once, so a long
   * or circular chain of them ends.
   */
  function writtenAs(expression: ts.Expression): ts.Expression[] {
    const forTest = inTest(expression);
    const written: ts.Expression[] = [];
    const pending = [expression];
    const seen = new Set<unknown>();
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const each = unwrap(next);
      if (ts.isConditionalExpression(each)) {
        pending.push(each.whenFalse, each.whenTrue);
        continue;
      }
      if (ts.isBinaryExpression(each)) {
        const { kind } = each.operatorToken;
        if (kind === ts.SyntaxKind.AmpersandAmpersandToken) {
          pending.push(each.right);
          continue;
        }
        if (kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) {
          pending.push(each.right, each.left);
          continue;
        }
      }
      const symbol = holderOf(each);
      const set = symbol && setTo(symbol, forTest);
      if (!symbol || !set) written.push(each);
      else if (!seen.has(symbol)) {
        seen.add(symbol);
        for (let i = set.length - 1; i >= 0; i--) pending.push(set[i] as ts.Expression);
      }
    }
    return written;
  }

  /** The member of each of these, when there are several. */
  function eachOf(expressions: readonly ts.Expression[], name: string): Value[] {
    const found = new Map<unknown, Value>();
    for (const each of expressions.length < 2 ? [] : expressions) {
      const value = evaluate(each);
      const read = value && member(value, name);
      if (read) found.set('module' in read ? read.module : read.node, read);
    }
    return [...found.values()];
  }

  const chosenBy = byRole<Map<string, Value[]>>();

  /** The member of each value that an expression can have; empty when it has only one. */
  function choices(expression: ts.Expression, name: string): Value[] {
    const chosen = chosenBy[inTest(expression) ? 'test' : 'other'];
    // Every use of one variable or field has the same answer, so it is found once.
    const symbol = holderOf(unwrap(expression));
    const held = symbol && chosen.get(symbol)?.get(name);
    if (held) return held;

    const base = sets().properties.has(name) ? evaluate(expression) : undefined;
    const set = base && assignedTo(base, name, inTest(expression));
    const values = set ?? eachOf(writtenAs(expression), name);
    if (symbol) {
      const byName = chosen.get(symbol) ?? new Map<string, Value[]>();
      chosen.set(symbol, byName.set(name, values));
    }
    return values;
  }

  /**
   * Whether what is written rests on an import of a module of the project that leads to nothing,
   * such as a name that two `export *` give. The compiler picks one of them, so what it says of
   * such a value is not used.
   */
  function leadsNowhere(written: ts.Node): boolean {
    return guarded(written, false, () => {
      if (ts.isExpression(written) && unwrap(written) !== written) {
        return leadsNowhere(unwrap(written));
      }
      if (ts.isPropertyAccessExpression(written) || ts.isNewExpression(written)) {
        return leadsNowhere(written.expression);
      }
      if (
        written.kind === ts.SyntaxKind.ThisKeyword ||
        written.kind === ts.SyntaxKind.SuperKeyword
      ) {
        const owner = ts.findAncestor(written.parent, ts.isClassLike);
        const clause = owner?.heritageClauses?.find(
          (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
        );
        const base = clause?.types[0]?.expression;
        return !!base && leadsNowhere(base);
      }
      if (!ts.isIdentifier(written)) return false;
      const declaration = symbolOf(written)?.declarations?.[0];
      if (!declaration) return false;
      const specifier = importedSpecifier(declaration);
      if (specifier !== undefined) {
        const from = pathOf(declaration.getSourceFile()) ?? '';
        return resolve(from, specifier) !== undefined && named(written).length === 0;
      }
      if (ts.isVariableDeclaration(declaration) || ts.isParameter(declaration)) {
        const { type, initializer } = declaration;
        if (type) return ts.isTypeReferenceNode(type) && leadsNowhere(type.typeName);
        return !!initializer && leadsNowhere(initializer);
      }
      return false;
    });
  }

  /*
   * Whether what is written leads out of the project: to a package that a module of the project
   * passes on, however many modules there are in between. Nothing is known of what the package
   * holds, so these are asked only for what has no value in the project.
   */

  /** What `names`, read in turn from the module that a specifier names, lead to. */
  function takenLeadsOut(from: string, specifier: string, names: string[]): boolean {
    if (isExternal(from, specifier)) return true;
    const target = resolve(from, specifier);
    return target !== undefined && moduleLeadsOut(target, names);
  }

  /** The same for a module of the project; with no names, for the module itself. */
  function moduleLeadsOut(path: string, names: string[]): boolean {
    return guarded(`out ${path} ${names.join('.')}`, false, () => {
      const table = tableOf(path);
      if (!table) return false;
      const [name, ...rest] = names;
      const own = name === undefined ? undefined : table.named.get(name);
      if (own) return own.some((exported) => exportedLeadsOut(path, exported, rest));
      if (table.wholes.length > 0) {
        return table.wholes.some((whole) => exportedLeadsOut(path, whole, names));
      }
      // Any name that the project does not declare can come from a package's `export *`.
      if (name === undefined || name === 'default') return false;
      return table.stars.some((specifier) => takenLeadsOut(path, specifier, names));
    });
  }

  function exportedLeadsOut(path: string, exported: Exported, rest: string[]): boolean {
    if ('local' in exported) return writtenLeadsOut(exported.local, rest);
    if ('declaration' in exported) return bindingLeadsOut(exported.declaration, rest);
    if ('value' in exported) return writtenLeadsOut(exported.value, rest);
    const names = exported.name === undefined ? rest : [exported.name, ...rest];
    return takenLeadsOut(path, exported.from, names);
  }

  /** What `names`, read from an expression, lead to. */
  function writtenLeadsOut(expression: ts.Expression, names: string[] = []): boolean {
    const written = unwrap(expression);
    const specifier = loadedModule(written);
    if (specifier !== undefined) {
      return takenLeadsOut(pathOf(written.getSourceFile()) ?? '', specifier, names);
    }
    if (ts.isPropertyAccessExpression(written)) {
      return writtenLeadsOut(written.expression, [written.name.text, ...names]);
    }
    if (ts.isElementAccessExpression(written)) {
      const key = written.argumentExpression;
      return ts.isStringLiteralLike(key)
        ? writtenLeadsOut(written.expression, [key.text, ...names])
        : writtenLeadsOut(written.expression);
    }
    if (ts.isObjectLiteralExpression(written)) {
      const [name, ...rest] = names;
      return written.properties.some((each) => {
        if (!each.name || !('text' in each.name) || each.name.text !== name) return false;
        if (ts.isPropertyAssignment(each)) return writtenLeadsOut(each.initializer, rest);
        return ts.isShorthandPropertyAssignment(each) && writtenLeadsOut(each.name, rest);
      });
    }
    if (!ts.isIdentifier(written)) return false;
    const symbol = symbolOf(written);
    // A global is external. `module` and `exports` are what this module itself exports.
    if (!symbol || isGlobalName(symbol, written.getSourceFile(), pathOf)) {
      return !/^(module|exports)$/.test(written.text);
    }
    const [first] = symbol.declarations ?? [];
    return !!first && bindingLeadsOut(first, names);
  }

  /** The same for a binding that an `import` or a `require` makes; false for any other. */
  function bindingLeadsOut(declaration: ts.Declaration, names: string[]): boolean {
    return guarded(declaration, false, () => {
      const from = pathOf(declaration.getSourceFile()) ?? '';
      const specifier = importedSpecifier(declaration);
      if (specifier === undefined) return false;
      if (ts.isImportSpecifier(declaration)) {
        const { name, propertyName } = declaration;
        return takenLeadsOut(from, specifier, [(propertyName ?? name).text, ...names]);
      }
      if (ts.isImportClause(declaration)) {
        return takenLeadsOut(from, specifier, ['default', ...names]);
      }
      const keys: string[] = [];
      let node: ts.Node = declaration;
      while (ts.isBindingElement(node)) {
        const key = node.propertyName ?? node.name;
        if (ts.isIdentifier(key) || ts.isStringLiteral(key)) keys.unshift(key.text);
        node = node.parent.parent;
      }
      if (ts.isVariableDeclaration(node) && node.initializer) {
        return writtenLeadsOut(node.initializer, [...keys, ...names]);
      }
      return takenLeadsOut(from, specifier, names);
    });
  }

  return {
    lookup,
    step,
    named,
    evaluate,
    member,
    assignedTo,
    wholeOf,
    wholesOf,
    opened,
    loadedLater,
    leadsNowhere,
    choices,
    leadsOut: writtenLeadsOut,
    tableOf,
    symbolOf,
    givenLater,
    isSetAgain,
    isMemberSet,
    fieldOf,
  };
}
