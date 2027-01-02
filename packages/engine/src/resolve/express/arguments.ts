import type { Dependency } from '@cs/contracts';
import ts from 'typescript';
import { unwrap } from '../syntax.ts';
import { methodCall } from './routers.ts';
import type { RouteCall } from './routes.ts';

/** The type and rule of the link from an endpoint to what an argument leads to. */
export interface Role extends Pick<Dependency, 'type' | 'rule'> {
  /** Set for an argument of a call, which has a role only when it is a function. */
  functionsOnly?: boolean;
}

const handler: Role = { type: 'HANDLED_BY', rule: 'handler' };
const middleware: Role = { type: 'USES_MIDDLEWARE', rule: 'middleware' };
const wrapper: Role = { type: 'USES_MIDDLEWARE', rule: 'wrapper' };

/** Arguments, with the elements of lists that are written there in place of the lists. */
function flattened(given: readonly ts.Expression[]): ts.Expression[] {
  return given.flatMap((each) => {
    const written = unwrap(ts.isSpreadElement(each) ? each.expression : each);
    return ts.isArrayLiteralExpression(written) ? flattened(written.elements) : [written];
  });
}

/**
 * The roles of what is written in the arguments of a route call (F11 spec, "Handlers and
 * middleware"). `isLinked` tells whether F04 has proven what is used, or called, by a node.
 */
export function rolesIn(
  { call, before, hasPath }: RouteCall,
  isLinked: (node: ts.Node) => boolean,
): Map<ts.Node, Role> {
  const roles = new Map<ts.Node, Role>();

  /** A member that is no entity itself stands for the entity that it is a member of. */
  function readEntity(written: ts.Expression, role: Role) {
    let node = written;
    while (!isLinked(node) && ts.isPropertyAccessExpression(node)) node = unwrap(node.expression);
    if (isLinked(node)) roles.set(node, role);
  }

  function read(written: ts.Expression, role: Role) {
    if (!ts.isCallExpression(written)) {
      readEntity(written, role);
      return;
    }
    const called = methodCall(written);
    if (called?.name.text === 'bind') {
      readEntity(called.object, role);
      return;
    }
    if (isLinked(written)) roles.set(written, wrapper);
    else readEntity(unwrap(written.expression), role);
    for (const argument of flattened(written.arguments)) {
      const isCall = ts.isCallExpression(argument) && methodCall(argument)?.name.text !== 'bind';
      if (!isCall) read(argument, { ...role, functionsOnly: true });
    }
  }

  for (const each of before.flatMap((all) => flattened(all.arguments))) read(each, middleware);
  const given = flattened(call.arguments.slice(hasPath ? 1 : 0));
  for (const [i, each] of given.entries()) read(each, i < given.length - 1 ? middleware : handler);
  return roles;
}
