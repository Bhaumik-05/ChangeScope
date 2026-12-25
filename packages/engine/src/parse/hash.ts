import { createHash } from 'node:crypto';
import type { Node } from 'web-tree-sitter';

const lineEndings = (text: string) => text.replaceAll('\r\n', '\n');

/**
 * SHA-256 over the syntax tree: node types and token texts, without comments and without the space
 * between tokens. Some grammars leave text in no node, such as the digits of a CSS `10px`, so the
 * text between two children is a token too. With no node, the hash is that of no tokens.
 */
export function contentHash(root?: Node, source = ''): string {
  const hash = createHash('sha256');
  const pending: (Node | string)[] = root === undefined ? [] : [root];
  const token = (text: string) => JSON.stringify(lineEndings(text));

  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (typeof item === 'string') {
      hash.update(item);
      continue;
    }
    if (item.type === 'comment') continue;
    if (item.childCount === 0) {
      hash.update(`${item.type} ${token(item.text)};`);
      continue;
    }

    const parts: (Node | string)[] = [];
    let end = item.startIndex;
    const gap = (upTo: number) => {
      const text = source.slice(end, upTo).trim();
      if (text !== '') parts.push(`${token(text)};`);
    };
    for (const child of item.children) {
      gap(child.startIndex);
      parts.push(child);
      end = child.endIndex;
    }
    gap(item.endIndex);

    hash.update(`${item.type}(`);
    pending.push(')', ...parts.reverse());
  }
  return hash.digest('hex');
}
