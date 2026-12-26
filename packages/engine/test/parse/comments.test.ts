import { describe, expect, it } from 'vitest';
import type { Node } from 'web-tree-sitter';
import { parseSources } from '../../src/index.ts';
import { loadParsers } from '../../src/parse/grammars.ts';
import type { Grammar } from '../../src/parse/types.ts';

/*
 * A comment says nothing, wherever it is written (AC9, AC15). Rather than one sample for each place
 * that has been found to matter, a comment is written before every token of each sample, one at a
 * time, and everything but the positions must stay the same.
 */

const mark = 'zzc';

const samples: Record<string, string> = {
  'a.jsx': `import React, * as All from 'react';
import { a as b } from './a';
export * as ns from './n';
export { c as d } from './c';
const { e: f = 1, ...g } = require('./m');
const h = await import('./h');
const i = require('mongoose').Types;
class Panel extends React.Component {
  state = { open: false };
  static make = () => new Panel();
  get title() { return 'x'; }
}
export function List({ rows = [], ...rest }) {
  if (!rows) return <p>none</p>;
  const empty = <p>empty</p>;
  return rows.length ? rows.map(
    (row) => <li key={row.id} {...rest} />
  ) : empty;
}
export const Field = React.memo(React.forwardRef((props, ref) => <input ref={ref} />));
export const save = asyncHandler(async (req, res) => { res.json(await f(req)); });
export default memo(List);
`,
  'b.js': `const express = require('express');
const x = 1, y = () => 2;
const router = express.Router();
router.get('/', (req, res) => res.send(x));
module.exports = { router, create: wrap(async () => {}), one: 1, ...y };
exports.two = exports.three = function named() {};
module.exports.four = memo(Four);
`,
  'c.ts': `import type { T } from './t';
import u = require('./u');
export default interface Props { id: string; 'on-change'(): void }
export type Kind = | 'a' | 'b';
export enum Color { Red = 1, Green }
export abstract class Base<P> implements Props {
  id!: string;
  abstract run(value: P): void;
  find(id: string): T;
  find(id: any) { return id as T; }
}
export function over(a: string): void;
export function over(a: any) { switch (a) { case 1: break; default: for (const k of a) k(); } }
declare module 'm' { export function inside(): void; }
namespace N { export const z = (<any>window).z; }
export = Base;
`,
  'd.css': `@import url("a.css") screen;
:root { --gap: 4px; }
.a, #b > .c { margin: 0 auto; }
@media (max-width: 600px) { .a { display: none } }
ul li:nth-child(2) { color: red }
`,
  'e.html': `<!doctype html>
<html>
<head><link rel="stylesheet" href="a.css"></head>
<body>
  <div id="root" class="a b">one <b>two</b> three</div>
  <pre>
  four  five
  </pre>
  <script src="a.js"></script>
</body>
</html>
`,
};

async function facts(path: string, text: string) {
  const { entities, files, limitations } = await parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [
      {
        path,
        package: '.',
        layer: 'unclassified',
        fileType: path.split('.').pop() ?? '',
        text,
      },
    ],
  });
  const [file] = files;
  return {
    entities: entities.map(({ id, range, ...rest }) => rest),
    imports: file?.imports.map(({ range, ...rest }) => rest),
    exports: file?.exports.map(({ range, ...rest }) => rest),
    names: file?.names.map((n) => n.entityId),
    limitations: limitations.map((l) => l.code),
  };
}

/** Where each token starts, and whether a line break is before it. */
function tokens(root: Node) {
  const found: { at: number; newLine: boolean }[] = [];
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.childCount === 0) {
      const before = root.text.slice(0, node.startIndex);
      found.push({ at: node.startIndex, newLine: /\n[ \t]*$/.test(before) });
    } else pending.push(...node.children);
  }
  return found.sort((a, b) => a.at - b.at);
}

const grammarOf: Record<string, Grammar> = {
  jsx: 'javascript',
  js: 'javascript',
  ts: 'typescript',
  css: 'css',
  html: 'html',
};

const betweenTags = (node: Node | null | undefined) =>
  node?.type === 'comment' && ['element', 'document'].includes(node.parent?.type ?? '');

describe('a comment anywhere', () => {
  it.each(Object.keys(samples))(
    'changes nothing but positions in %s',
    async (path) => {
      const text = samples[path] ?? '';
      const type = path.split('.').pop() ?? '';
      const grammar = grammarOf[type] ?? 'css';
      const parser = (await loadParsers()).get(grammar);
      const expected = await facts(path, text);
      expect(expected.limitations).toEqual([]);

      const differing = new Set<string>();
      let tried = 0;
      for (const { at, newLine } of tokens(parser?.parse(text)?.rootNode as Node)) {
        // A line comment only where a line already ends: elsewhere it would end a statement.
        const comments = [grammar === 'html' ? `<!-- ${mark} -->` : `/* ${mark} */`];
        if (newLine && grammar !== 'css' && grammar !== 'html') comments.push(`// ${mark}\n`);
        for (const comment of comments) {
          const written = text.slice(0, at) + comment + text.slice(at);
          const tree = parser?.parse(written);
          const node = tree?.rootNode.descendantForIndex(at, at + 2);
          // Inside a string, a tag or JSX text this is not a comment. In a script, a comment that
          // the grammar rejects still counts; in HTML, `<!--` is not one inside a tag.
          const rejected = tree?.rootNode.hasError ?? true;
          if (grammar === 'html' ? rejected : !rejected && node?.type !== 'comment') continue;
          // The grammar also takes one inside a tag or a doctype, where HTML has no comments.
          if (grammar === 'html' && !betweenTags(node)) continue;
          tried += 1;
          const actual = await facts(path, written);
          if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            differing.add(
              `${comment.slice(0, 2)} before: ${text.slice(at, at + 24).split('\n')[0]}`,
            );
          }
        }
      }

      // The samples have far more places than this: it catches a filter that skips them all.
      expect(tried).toBeGreaterThan(15);
      expect([...differing]).toEqual([]);
    },
    120_000,
  );
});
