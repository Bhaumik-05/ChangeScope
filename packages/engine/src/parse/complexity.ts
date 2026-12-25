import type { Node } from 'web-tree-sitter';
import { pushReversed } from './stack.ts';

const counted = new Set([
  'if_statement',
  'for_statement',
  // Both `for-in` and `for-of`.
  'for_in_statement',
  'while_statement',
  'do_statement',
  'switch_case',
  'catch_clause',
  'ternary_expression',
]);
const countedOperators = new Set(['&&', '||', '??']);

/**
 * The cyclomatic complexity of a callable. `separate` holds the functions and classes that are
 * entities of their own, which count for themselves only.
 */
export function complexityOf(fn: Node, separate: ReadonlySet<number>): number {
  let complexity = 1;
  const pending = [fn];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const operator =
      node.type === 'binary_expression' ? node.childForFieldName('operator')?.text : undefined;
    if (counted.has(node.type) || countedOperators.has(operator ?? '')) complexity += 1;
    pushReversed(
      pending,
      node.namedChildren.filter((c) => !separate.has(c.id)),
    );
  }
  return complexity;
}
