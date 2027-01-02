import ts from 'typescript';
import { bindingFollower } from '../bindings.ts';
import type { ScriptContext } from '../context.ts';
import { unwrap } from '../syntax.ts';

/** An application or a router of Express. */
export interface Router {
  /** The call that makes it. */
  made: ts.Expression;
  isApplication: boolean;
}

/**
 * Finds the application or router that an expression leads to, through constants and members of
 * objects (F11 spec, "Express: routers and endpoints").
 */
export function routerFollower(context: ScriptContext) {
  const { packageMember } = context;
  const stepFrom = bindingFollower(context);
  /** One for each call that makes one, so that what leads to the same one is the same. */
  const known = new Map<ts.Expression, Router | undefined>();

  function madeBy(made: ts.Expression): Router | undefined {
    if (!ts.isCallExpression(made) && !ts.isNewExpression(made)) return undefined;
    if (!known.has(made)) {
      const member = packageMember(made.expression);
      const read = member?.specifier === 'express' ? member.names.join('.') : undefined;
      const isApplication = read === '' && ts.isCallExpression(made);
      known.set(made, isApplication || read === 'Router' ? { made, isApplication } : undefined);
    }
    return known.get(made);
  }

  return (expression: ts.Expression): Router | undefined => {
    let written: ts.Expression | undefined = unwrap(expression);
    for (let steps = 0; written && steps < 10; steps += 1) {
      const router = madeBy(written);
      if (router) return router;
      written = stepFrom(written)?.next;
    }
    return undefined;
  };
}
