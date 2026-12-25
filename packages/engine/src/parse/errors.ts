import type { Node } from 'web-tree-sitter';
import { pushReversed } from './stack.ts';

/**
 * The places where a tree has a syntax error, in source order: each error or missing node, and
 * otherwise the deepest node that is marked as holding an error, which some grammars do without
 * making such a node.
 */
export function errorNodes(root: Node): Node[] {
  const found: Node[] = [];
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.isError || node.isMissing) {
      found.push(node);
      continue;
    }
    if (!node.hasError) continue;
    const inside = node.children.filter((c) => c.hasError || c.isError || c.isMissing);
    if (inside.length === 0) found.push(node);
    else pushReversed(pending, inside);
  }
  return found;
}
