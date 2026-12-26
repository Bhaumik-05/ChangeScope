import { buildSignature, type Fragment, type SignatureParameter } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import { isComment } from './names.ts';
import { pushReversed } from './stack.ts';

/**
 * The source of a parameter or type as one line, without comments and with `…` for every default
 * value inside it, so that no default is copied from the source (NFR-02).
 */
function render(node: Node): string {
  const edits: { from: number; to: number; text: string }[] = [];
  const pending = [node];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (isComment(next)) {
      edits.push({ from: next.startIndex, to: next.endIndex, text: '' });
      continue;
    }
    const isDefault =
      next.type === 'assignment_pattern' || next.type === 'object_assignment_pattern';
    const value = isDefault ? next.childForFieldName('right') : null;
    if (value) edits.push({ from: value.startIndex, to: value.endIndex, text: '…' });
    pushReversed(
      pending,
      next.namedChildren.filter((c) => c.id !== value?.id),
    );
  }

  let text = node.text;
  // From the end, so that the earlier offsets stay right.
  for (const edit of edits.sort((a, b) => b.from - a.from)) {
    const [from, to] = [edit.from - node.startIndex, edit.to - node.startIndex];
    text = `${text.slice(0, from)}${edit.text}${text.slice(to)}`;
  }
  return text.replace(/\s+/g, ' ').trim();
}

/** A type annotation without its leading colon. */
const typeText = (annotation: Node) => render(annotation).replace(/^:\s*/, '');

function parameterOf(node: Node): SignatureParameter {
  // TypeScript wraps each parameter; in JavaScript the pattern is the parameter.
  const pattern = node.childForFieldName('pattern');
  if (pattern) {
    const type = node.childForFieldName('type');
    const optional = node.type === 'optional_parameter' ? '?' : '';
    return {
      name: `${render(pattern)}${optional}`,
      ...(type && { type: typeText(type) }),
      ...(node.childForFieldName('value') && { defaultExpression: '…' }),
    };
  }
  if (node.type === 'assignment_pattern') {
    const left = node.childForFieldName('left');
    if (left) return { name: render(left), defaultExpression: '…' };
  }
  return { name: render(node) };
}

/** The signature of a function or method node (FR-10). */
export function signatureOf(fn: Node): Fragment {
  // `x => x` has one parameter and no list.
  const single = fn.childForFieldName('parameter');
  const list = fn.childForFieldName('parameters')?.namedChildren ?? [];
  const written = single ? [single] : list.filter((c) => !isComment(c));
  const returned = fn.childForFieldName('return_type');
  return buildSignature({
    parameters: written.map(parameterOf),
    ...(returned && { returnType: typeText(returned) }),
  });
}
