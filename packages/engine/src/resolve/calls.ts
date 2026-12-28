import type { Entity } from '@cs/contracts';
import ts from 'typescript';
import { type Following, isGlobalName, type Value } from './follow.ts';
import type { Module } from './modules.ts';
import { importedSpecifier, isInherited, loadedModule, unwrap } from './syntax.ts';
import type { Find, Unlinked } from './uses.ts';

export type CallOutcome =
  | { external: true }
  | { reason: 'unknown-receiver' | 'ambiguous' | 'computed-member'; candidates: string[] };

export interface Calling extends Omit<Following, 'isExternal' | 'isTest'> {
  moduleOf(from: string, specifier: string): Module;
  named(name: ts.Identifier): Value[];
  evaluate(expression: ts.Expression): Value | undefined;
  /** What a variable holds that is given a module after its declaration. */
  opened(value: Value): Value;
  /** The `require('m')` that a variable is given after its declaration. */
  loadedLater(declaration: ts.Node): ts.Expression | undefined;
  /** Whether a member can be one of several things, which is reported at the import. */
  isEither(value: Value, name: string): boolean;
  /** Whether what is written is passed on from a package by modules of the project. */
  leadsOut(expression: ts.Expression): boolean;
  /** The entity of a value, when the file has a path of imports to it. */
  targetOf(value: Value, from: string): string | undefined;
  entities: readonly Entity[];
  /** The entities that `owner.name` can be, when `owner` can be of several types. */
  eitherOf(owner: ts.Expression, name: string, from: string): string[] | undefined;
}

/**
 * Where the start of a receiver comes from. `failed`: an import that leads nowhere, which is
 * reported at the import, if at all.
 */
type Origin = 'external' | 'failed' | 'project';

const external: CallOutcome = { external: true };

/**
 * What a call or a component tag with no proven target is (F04 spec, "Calls with no proven
 * target"): external, unresolved, or nothing to report.
 */
export function callClassifier(calling: Calling) {
  const { checker, pathOf, moduleOf, named, evaluate, leadsOut, targetOf } = calling;

  const methods = new Map<string, string[]>();
  for (const entity of calling.entities) {
    if (entity.kind !== 'method') continue;
    const held = methods.get(entity.name);
    if (held) held.push(entity.id);
    else methods.set(entity.name, [entity.id]);
  }

  function originOfName(name: ts.Identifier, from: string): Origin {
    const symbol = checker.getSymbolAtLocation(name);
    const first = symbol?.declarations?.[0];
    if (!symbol || !first || isGlobalName(symbol, name.getSourceFile(), pathOf)) return 'external';
    const later = calling.loadedLater(first);
    const specifier = later ? loadedModule(later) : importedSpecifier(first);
    if (specifier === undefined) return 'project';
    const module = moduleOf(from, specifier);
    if (module.kind === 'external' || leadsOut(name)) return 'external';
    return module.kind === 'script' && named(name).length > 0 ? 'project' : 'failed';
  }

  /** The origin of `a.b.c`: that of `a`, unless a call in between returns a value of its own. */
  function originOf(receiver: ts.Expression, from: string): Origin {
    let root = unwrap(receiver);
    while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
      root = unwrap(root.expression);
    }
    if (ts.isIdentifier(root)) return originOfName(root, from);
    if (ts.isMetaProperty(root)) return 'external';
    if (root.kind === ts.SyntaxKind.SuperKeyword) {
      const owner = ts.findAncestor(root.parent, ts.isClassLike);
      const base = owner?.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
      const written = base?.types[0]?.expression;
      return written ? originOf(written, from) : 'project';
    }
    const specifier = loadedModule(root);
    const loaded = specifier === undefined ? undefined : moduleOf(from, specifier);
    return loaded?.kind === 'external' ? 'external' : 'project';
  }

  /** A member of a value that is not an entity, or whose type is not known. */
  function member(access: ts.PropertyAccessExpression, from: string): CallOutcome | undefined {
    const origin = originOf(access.expression, from);
    if (origin !== 'project') return origin === 'external' ? external : undefined;

    // A name that a module of the project does not export is reported at the import.
    const held = evaluate(access.expression);
    const base = held && calling.opened(held);
    if (base && 'module' in base && !isInherited(access.name)) return undefined;
    if (base && calling.isEither(base, access.name.text)) return undefined;

    const either = calling.eitherOf(access.expression, access.name.text, from);
    if (either) return { reason: 'ambiguous', candidates: either };

    const declarations = checker.getSymbolAtLocation(access.name)?.declarations ?? [];
    if (declarations.length > 0 && declarations.every((d) => !pathOf(d.getSourceFile()))) {
      return external;
    }
    const types = new Set(declarations.flatMap((node) => targetOf({ node }, from) ?? []));
    if (types.size > 1) return { reason: 'ambiguous', candidates: [...types] };
    const candidates = methods.get(access.name.text);
    return candidates ? { reason: 'unknown-receiver', candidates: [...candidates] } : external;
  }

  return ({ callee, tag }: Unlinked, from: string, find: Find): CallOutcome | undefined => {
    const written = unwrap(callee);
    if (leadsOut(written)) return external;
    let outcome: CallOutcome | undefined;
    if (ts.isIdentifier(written)) {
      outcome = originOfName(written, from) === 'external' ? external : undefined;
    } else if (written.kind === ts.SyntaxKind.SuperKeyword) {
      outcome = originOf(written, from) === 'external' ? external : undefined;
    } else if (ts.isPropertyAccessExpression(written)) {
      outcome = member(written, from);
    } else if (ts.isElementAccessExpression(written)) {
      const origin = originOf(written.expression, from);
      if (origin === 'external') return external;
      const receiver = unwrap(written.expression);
      const name = ts.isPropertyAccessExpression(receiver) ? receiver.name : receiver;
      if (origin === 'project' && find(name, false) !== undefined) {
        outcome = { reason: 'computed-member', candidates: [] };
      }
    }
    // A tag is no call: only where it leads out of the project is noted.
    return tag && outcome && !('external' in outcome) ? undefined : outcome;
  };
}
