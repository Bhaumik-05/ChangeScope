import ts from 'typescript';
import type { ScriptContext } from '../context.ts';
import { unwrap } from '../syntax.ts';

/** What an expression leads to in one step: where it is declared, and what it is given there. */
export interface Step {
  node: ts.Node;
  next?: ts.Expression;
}

/** Follows constants and members of objects, one step at a time. What can be several is none. */
export function bindingFollower({ follow }: Pick<ScriptContext, 'follow'>) {
  return (written: ts.Expression): Step | undefined => {
    if (ts.isIdentifier(written) && follow.named(written, false).length > 1) return undefined;
    let value = follow.evaluate(written);
    if (value && 'module' in value) {
      const [whole, another] = follow.wholesOf(value.module);
      value = another ? undefined : whole;
    }
    if (value && 'node' in value && ts.isBindingElement(value.node)) value = takenBy(value.node);
    if (!value || 'module' in value) return undefined;
    const { node } = value;
    if (ts.isVariableDeclaration(node) && follow.isSetAgain(node)) return undefined;
    const holds = ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node);
    const given = holds ? node.initializer : node;
    const next = given && ts.isExpression(given) ? unwrap(given) : undefined;
    return { node, ...(next && next !== written && { next }) };
  };

  /** What `const { a } = b` takes from `b`. */
  function takenBy(element: ts.BindingElement) {
    const key = element.propertyName ?? element.name;
    const holder = element.parent.parent;
    if (element.initializer || element.dotDotDotToken || follow.isSetAgain(element))
      return undefined;
    if (!ts.isObjectBindingPattern(element.parent) || !ts.isIdentifier(key)) return undefined;
    if (!ts.isVariableDeclaration(holder) || !holder.initializer) return undefined;
    const whole = follow.evaluate(holder.initializer);
    return whole && follow.member(whole, key.text);
  }
}
