import ts from 'typescript';
import type { Exported } from './exports.ts';
import type { Following, follower } from './follow.ts';
import { importedSpecifier, loadedModule, takesByName, unwrap } from './syntax.ts';

/** What is read from a package, such as `models.Order` of `mongoose`. */
export interface PackageMember {
  specifier: string;
  /** The names read in turn; empty for the package itself, which is also its default export. */
  names: readonly string[];
}

type Given = PackageMember | undefined;

/** The one member that all of these are; nothing when one of them is something else. */
function same(all: readonly Given[]): Given {
  const [first] = all;
  return new Set(all.map((each) => JSON.stringify(each))).size === 1 ? first : undefined;
}

/**
 * Finds the package, and the member of it, that an expression leads to by its bindings: imports,
 * exports, `require`, constants and the members of objects (F11 spec, "Input and output"). A name
 * alone never counts. What can be several things is none.
 */
export function packageFollower(
  { resolve, isExternal, pathOf }: Pick<Following, 'resolve' | 'isExternal' | 'pathOf'>,
  follow: ReturnType<typeof follower>,
) {
  /** What is being followed, so that a cycle ends. */
  const open = new Set<unknown>();
  function guarded(key: unknown, find: () => Given): Given {
    if (open.has(key)) return undefined;
    open.add(key);
    try {
      return find();
    } finally {
      open.delete(key);
    }
  }
  const pathOfNode = (node: ts.Node) => pathOf(node.getSourceFile()) ?? '';

  /** What `names`, read in turn from the module that a specifier names, are. */
  function taken(from: string, specifier: string, names: readonly string[]): Given {
    if (isExternal(from, specifier)) return { specifier, names };
    const target = resolve(from, specifier);
    return target === undefined
      ? undefined
      : guarded(`${target} ${names.join('.')}`, () => ofModule(target, names));
  }

  function ofModule(path: string, names: readonly string[]): Given {
    const table = follow.tableOf(path);
    if (!table) return undefined;
    const [name, ...rest] = names;
    const own = name === undefined ? undefined : table.named.get(name);
    if (own) return same(own.map((exported) => ofExported(path, exported, rest)));
    if (table.wholes.length > 0) {
      // An `import` of what `module.exports` gives takes it as the default export.
      const read = name === 'default' ? rest : names;
      return same(table.wholes.map((whole) => ofExported(path, whole, read)));
    }
    if (name === undefined || name === 'default') return undefined;
    // Each `export *` can give the name, and nothing is known of what a package has.
    const giving = table.stars.filter((specifier) => {
      const target = resolve(path, specifier);
      if (target === undefined) return true;
      const found = follow.lookup(target, name);
      return found === 'opaque' || found.values.length > 0;
    });
    const [only, another] = giving;
    return only !== undefined && another === undefined ? taken(path, only, names) : undefined;
  }

  function ofExported(path: string, exported: Exported, rest: readonly string[]): Given {
    if ('local' in exported) return ofExpression(exported.local, rest);
    if ('declaration' in exported) return ofDeclaration(exported.declaration, rest);
    if ('value' in exported) return ofExpression(exported.value, rest);
    return taken(
      path,
      exported.from,
      exported.name === undefined ? rest : [exported.name, ...rest],
    );
  }

  /** What `names`, read from an expression, are. */
  function ofExpression(expression: ts.Expression, names: readonly string[]): Given {
    const written = unwrap(expression);
    const specifier = loadedModule(written);
    if (specifier !== undefined) return taken(pathOfNode(written), specifier, names);
    if (ts.isPropertyAccessExpression(written)) {
      return ofExpression(written.expression, [written.name.text, ...names]);
    }
    if (ts.isElementAccessExpression(written)) {
      const key = written.argumentExpression;
      return ts.isStringLiteralLike(key)
        ? ofExpression(written.expression, [key.text, ...names])
        : undefined;
    }
    if (ts.isObjectLiteralExpression(written)) return ofObject(written, names);
    if (!ts.isIdentifier(written)) return undefined;
    const [declaration, another] = follow.symbolOf(written)?.declarations ?? [];
    return declaration && !another ? ofDeclaration(declaration, names) : undefined;
  }

  function ofObject(object: ts.ObjectLiteralExpression, names: readonly string[]): Given {
    const [name, ...rest] = names;
    const given = object.properties.filter(
      (each) => !each.name || !('text' in each.name) || each.name.text === name,
    );
    // A spread or a computed name can give the member too.
    const [only, another] = given;
    if (!only || another) return undefined;
    if (ts.isShorthandPropertyAssignment(only)) return ofExpression(only.name, rest);
    return ts.isPropertyAssignment(only) && 'text' in only.name
      ? ofExpression(only.initializer, rest)
      : undefined;
  }

  function ofDeclaration(declaration: ts.Declaration, names: readonly string[]): Given {
    return guarded(declaration, () => {
      if (
        ts.isVariableDeclaration(declaration) ||
        ts.isBindingElement(declaration) ||
        ts.isParameter(declaration)
      ) {
        return ofVariable(declaration, names);
      }
      const specifier = importedSpecifier(declaration);
      if (specifier === undefined) return undefined;
      const read = ts.isImportSpecifier(declaration)
        ? [(declaration.propertyName ?? declaration.name).text]
        : ts.isImportClause(declaration)
          ? ['default']
          : [];
      return taken(pathOfNode(declaration), specifier, [...read, ...names]);
    });
  }

  function ofVariable(
    declaration: ts.VariableDeclaration | ts.BindingElement | ts.ParameterDeclaration,
    names: readonly string[],
  ): Given {
    const keys: string[] = [];
    let node: ts.Node = declaration;
    if (!takesByName(declaration)) return undefined;
    while (ts.isBindingElement(node)) {
      const key = node.propertyName ?? node.name;
      // With a default, it can be something else.
      if (node.initializer || !(ts.isIdentifier(key) || ts.isStringLiteral(key))) return undefined;
      keys.unshift(key.text);
      node = node.parent.parent;
    }
    if (ts.isParameter(node)) return ofType(node.type, keys, names);
    if (!ts.isVariableDeclaration(node) || ts.isParameter(declaration)) return undefined;
    const given = node.initializer
      ? follow.isSetAgain(declaration)
        ? undefined
        : node.initializer
      : follow.givenLater(node);
    return given && ofExpression(given, [...keys, ...names]);
  }

  /**
   * What `names` are, read from a parameter whose written type is `typeof import('m')`, or from
   * which `keys` are destructured down to a member of this type.
   */
  function ofType(
    type: ts.TypeNode | undefined,
    keys: readonly string[],
    names: readonly string[],
  ): Given {
    if (!type) return undefined;
    if (ts.isImportTypeNode(type)) {
      const { argument, isTypeOf, qualifier } = type;
      const literal = ts.isLiteralTypeNode(argument) ? argument.literal : undefined;
      return isTypeOf && !qualifier && literal && ts.isStringLiteral(literal)
        ? taken(pathOfNode(type), literal.text, [...keys, ...names])
        : undefined;
    }
    const [key, ...rest] = keys;
    if (key === undefined) return undefined;
    if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
      const [value, another] = follow.named(type.typeName, true);
      if (!value || another || 'module' in value) return undefined;
      const { node } = value;
      if (ts.isInterfaceDeclaration(node)) return ofMember(node.members, key, rest, names);
      return ts.isTypeAliasDeclaration(node)
        ? guarded(node, () => ofType(node.type, keys, names))
        : undefined;
    }
    return ts.isTypeLiteralNode(type) ? ofMember(type.members, key, rest, names) : undefined;
  }

  function ofMember(
    members: readonly ts.TypeElement[],
    key: string,
    keys: readonly string[],
    names: readonly string[],
  ): Given {
    const member = members.find(
      (each) => each.name && 'text' in each.name && each.name.text === key,
    );
    return member && ts.isPropertySignature(member) ? ofType(member.type, keys, names) : undefined;
  }

  return (expression: ts.Expression): Given => {
    const found = ofExpression(expression, []);
    if (!found) return undefined;
    const names = [...found.names];
    while (names[0] === 'default') names.shift();
    return { specifier: found.specifier, names };
  };
}
