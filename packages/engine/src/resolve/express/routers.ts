import type { Dependency } from '@cs/contracts';
import ts from 'typescript';
import { bindingFollower } from '../bindings.ts';
import type { ScriptContext } from '../context.ts';
import { nodeFinder } from '../node-finder.ts';
import { isRequire, unwrap } from '../syntax.ts';

/** An application or a router of Express. */
export interface Router {
  /** The call that makes it. */
  made: ts.Expression;
  isApplication: boolean;
}

/** The methods of a route call. */
export const methods: ReadonlySet<string> = new Set(
  'get post put patch delete head options all'.split(' '),
);
/** What gives back the application or router that it is called on. */
const chaining = new Set([...methods, ...'use param set enable disable engine'.split(' ')]);

/** The object and the name of a call of a method, as in `object.name()`. */
export function methodCall(
  node: ts.Node,
): { object: ts.Expression; name: ts.Identifier } | undefined {
  if (!ts.isCallExpression(node)) return undefined;
  const callee = unwrap(node.expression);
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)
    ? { object: unwrap(callee.expression), name: callee.name }
    : undefined;
}

/** Whether a call is `require('m')`, which leads to what the module exports. */
export const loadsModule = (node: ts.Node): boolean => isRequire(node);

/** Whether a call is one of those that are chained on an application or a router. */
export const isChaining = (node: ts.Node) => chaining.has(methodCall(node)?.name.text ?? '');

/** The function that a declaration or a value is or holds. */
function functionIn(node: ts.Node): ts.FunctionLikeDeclaration | undefined {
  const holds =
    ts.isVariableDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isPropertyDeclaration(node);
  const held = holds ? node.initializer && unwrap(node.initializer) : node;
  return held && ts.isFunctionLike(held) && 'body' in held && held.body
    ? (held as ts.FunctionLikeDeclaration)
    : undefined;
}

/** What a function can return. */
function returnedBy({ body }: ts.FunctionLikeDeclaration): ts.Expression[] {
  if (!body) return [];
  if (!ts.isBlock(body)) return [body];
  const found: ts.Expression[] = [];
  const pending: ts.Node[] = [body];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
    ts.forEachChild(node, (child) => {
      if (!ts.isFunctionLike(child) && !ts.isClassLike(child)) pending.push(child);
    });
  }
  return found;
}

/**
 * Finds the applications and routers that an expression can lead to: through constants, members of
 * objects, fields of classes, what functions of the project return, and what the calls that F04
 * has proven pass to them (F11 spec, "Express: routers and endpoints").
 */
export function routerFollower(context: ScriptContext, links: readonly Dependency[]) {
  const { packageMember, follow, entityOf, byId, sources, tests } = context;
  const stepFrom = bindingFollower(context);
  const nodeAt = nodeFinder(context);

  const calls = new Map<string, Dependency[]>();
  for (const link of links) {
    if (link.type !== 'CALLS') continue;
    const held = calls.get(link.targetId);
    if (held) held.push(link);
    else calls.set(link.targetId, [link]);
  }

  /** What has been found, so that what leads to one router gives the same object. */
  const known = new Map<ts.Expression, readonly Router[]>();
  const open = new Set<ts.Expression>();
  let isCut = false;

  function functionOf(callee: ts.Expression): ts.FunctionLikeDeclaration | undefined {
    const value = follow.evaluate(callee);
    if (!value || 'module' in value) return undefined;
    const { node } = value;
    return ts.isVariableDeclaration(node) && follow.isSetAgain(node) ? undefined : functionIn(node);
  }

  /** The class that an expression leads to an object of. */
  function classOf(expression: ts.Expression): ts.ClassLikeDeclaration | undefined {
    let written: ts.Expression | undefined = unwrap(expression);
    for (let steps = 0; written && steps < 10; steps += 1) {
      if (ts.isNewExpression(written)) {
        const made = follow.evaluate(written.expression);
        return made && 'node' in made && ts.isClassLike(made.node) ? made.node : undefined;
      }
      written = stepFrom(written)?.next;
    }
    return undefined;
  }

  /** What the class of `object` sets its field `name` to. */
  function fieldOf(object: ts.Expression, name: string): ts.Expression | undefined {
    if (object.kind === ts.SyntaxKind.ThisKeyword) return follow.fieldOf(object, name);
    // Any member that is not static stands for an object of its class.
    const member = classOf(object)?.members.find(
      (each) =>
        ts.isConstructorDeclaration(each) ||
        (ts.isPropertyDeclaration(each) && each.name.getText() === name),
    );
    return member && follow.fieldOf(member, name);
  }

  /** What the calls of its function pass for a parameter, those of test files left out. */
  function passedFor(parameter: ts.ParameterDeclaration): ts.Expression[] {
    const { parent: of } = parameter;
    if (!ts.isIdentifier(parameter.name) || parameter.dotDotDotToken) return [];
    if (follow.isSetAgain(parameter)) return [];
    const index = of.parameters.indexOf(parameter);
    const { parent } = of;
    const isHeld =
      ts.isVariableDeclaration(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isBinaryExpression(parent);
    const declared = ts.isConstructorDeclaration(of) ? parent : of;
    const id = entityOf(declared) ?? (isHeld ? entityOf(parent) : undefined);
    return (calls.get(id ?? '') ?? []).flatMap(({ sourceId, evidence }) => {
      const path = byId.get(sourceId)?.path;
      if (path === undefined || tests.has(path)) return [];
      return evidence.flatMap((range) => {
        const call = nodeAt(path, range);
        if (!call || !(ts.isCallExpression(call) || ts.isNewExpression(call))) return [];
        const given = call.arguments?.slice(0, index + 1) ?? [];
        const argument = given[index];
        return argument && !given.some(ts.isSpreadElement) ? [argument] : [];
      });
    });
  }

  function madeBy(made: ts.CallExpression | ts.NewExpression): Router | undefined {
    const member = packageMember(made.expression);
    if (member?.specifier !== 'express') return undefined;
    const read = member.names.join('.');
    const isApplication = read === '' && ts.isCallExpression(made);
    // What a test makes gives no endpoint.
    const inTest = tests.has(sources.pathOf(made.getSourceFile()) ?? '');
    return (isApplication || read === 'Router') && !inTest ? { made, isApplication } : undefined;
  }

  function find(written: ts.Expression): readonly Router[] {
    // `require('./routes')` is a call too, and leads to what that file exports.
    if ((ts.isCallExpression(written) && !loadsModule(written)) || ts.isNewExpression(written)) {
      const router = madeBy(written);
      if (router) return [router];
      if (ts.isNewExpression(written)) return [];
      const called = isChaining(written) ? methodCall(written) : undefined;
      const on = called ? routersOf(called.object) : [];
      if (on.length > 0) return on;
      const returning = functionOf(written.expression);
      return returning ? returnedBy(returning).flatMap(routersOf) : [];
    }
    if (ts.isPropertyAccessExpression(written)) {
      const field = fieldOf(unwrap(written.expression), written.name.text);
      if (field) return routersOf(field);
    }
    const step = stepFrom(written);
    if (!step) return [];
    if (ts.isParameter(step.node)) return passedFor(step.node).flatMap(routersOf);
    if (ts.isPropertyDeclaration(step.node)) {
      const field = follow.fieldOf(step.node, step.node.name.getText());
      return field ? routersOf(field) : [];
    }
    return step.next ? routersOf(step.next) : [];
  }

  function routersOf(expression: ts.Expression): readonly Router[] {
    const written = unwrap(expression);
    const held = known.get(written);
    if (held) return held;
    if (open.has(written)) {
      isCut = true;
      return [];
    }
    if (open.size === 0) isCut = false;
    open.add(written);
    try {
      const found = [...new Set(find(written))];
      // What is found inside a cycle can be cut short by it.
      if (!isCut || open.size === 1) known.set(written, found);
      return found;
    } finally {
      open.delete(written);
    }
  }

  return { routersOf, functionOf };
}
