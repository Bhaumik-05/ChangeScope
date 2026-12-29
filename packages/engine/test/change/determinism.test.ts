import type { ChangedEntity, Limitation } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import {
  type Comparison,
  type DiffResult,
  detectChanges,
  type IndexedRevision,
  type ParsedFile,
  pairedEvidence,
} from '../../src/index.ts';
import { compareFiles, lines } from './helpers.ts';

// F06 T10: AC21. The entries and their order are worked out by hand from the spec. That base equal
// to head gives empty lists is in `compare-revisions.test.ts`.

type Order = <T>(items: readonly T[]) => T[];

/** A small deterministic shuffle, so a failing order can be repeated. */
const shuffledBy =
  (seed: number): Order =>
  (items) => {
    const copy = [...items];
    let state = seed;
    for (let i = copy.length - 1; i > 0; i -= 1) {
      state = (state * 1103515245 + 12345) % 2147483648;
      const j = state % (i + 1);
      const held = copy[i] as (typeof copy)[number];
      copy[i] = copy[j] as (typeof copy)[number];
      copy[j] = held;
    }
    return copy;
  };

const reversed: Order = (items) => [...items].reverse();

/** The names inside one import stay: they are in the order of the source, which counts. */
const reorderFile = (file: ParsedFile, order: Order): ParsedFile => ({
  ...file,
  imports: order(file.imports),
  exports: order(file.exports),
  names: order(file.names),
  references: order(file.references),
});

function reorderRevision({ index, parsed, texts }: IndexedRevision, order: Order): IndexedRevision {
  return {
    index: {
      ...index,
      files: order(index.files).map((file) => ({
        ...file,
        roleEvidence: order(file.roleEvidence),
      })),
      entities: order(index.entities),
      dependencies: order(index.dependencies).map((link) => ({
        ...link,
        evidence: order(link.evidence),
      })),
      unresolvedReferences: order(index.unresolvedReferences).map((reference) => ({
        ...reference,
        candidateTargetIds: order(reference.candidateTargetIds),
      })),
      diagnostics: order(index.diagnostics),
    },
    parsed: order(parsed).map((file) => reorderFile(file, order)),
    texts: new Map(order([...texts])),
  };
}

const reorderDiff = ({ files, limitations }: DiffResult, order: Order): DiffResult => ({
  files: order(files).map((file) => ({ ...file, hunks: order(file.hunks) })),
  limitations: order(limitations),
});

/** The result and its evidence as JSON, from the inputs of a comparison in the order given. */
async function resultOf({ base, head, diff }: Comparison, ofBase: Order, ofHead: Order) {
  const sides = { base: reorderRevision(base, ofBase), head: reorderRevision(head, ofHead) };
  const changes = await detectChanges({ ...sides, diff: reorderDiff(diff, ofHead) });
  return JSON.stringify([changes, await pairedEvidence(sides, changes.changedEntities)]);
}

/** An entry as `modified a.js|file|a.js: renamed [syntax-error]`. */
const entry = (e: ChangedEntity) =>
  [
    `${e.changeKind} ${e.key.slice(e.key.indexOf('|') + 1)}:`,
    ...e.detailKinds,
    ...(e.fallbackReason ? [`[${e.fallbackReason}]`] : []),
  ].join(' ');

const returning = (name: string, value: number | string) =>
  lines(`function ${name}() {`, `  return ${value};`, '}');
const partsImport = "import { One, Two } from './parts.jsx';";
const widget = (tag: string) =>
  lines(
    "import React from 'react';",
    'export class Widget extends React.Component {',
    `  render() { return <${tag} />; }`,
    '}',
  );
const typed = (rate: number) =>
  lines(
    'export function kept(a, b) {',
    '  return a + b;',
    '}',
    'export function total(price) {',
    `  return price * ${rate};`,
    '}',
  );

/** One edit for each rule that reads a list: groups, records, links, ranges, renames and errors. */
const compareAll = () =>
  compareFiles(
    {
      'a.css': lines('.a { color: red; }', '.b { color: blue; }', '.c { margin: 0; }'),
      'body.js': lines("import a from 'a';", "import b from 'b';", 'a(b, 1);'),
      'broken.js': returning('one', 1) + returning('two', 2),
      'dup.js': returning('dup', 1) + returning('dup', 2),
      'imports.js': lines("import a from 'a';", "import b from 'b';", 'a(b);'),
      'index.html':
        '<!doctype html>\n<html><body><p>a</p><script src="a.js"></script></body></html>',
      'many.js': returning('many', 1) + returning('many', 2) + returning('many', 3),
      'old.js': typed(2),
      'page.jsx': lines(partsImport, 'export function Page() {', '  return <p><One /></p>;', '}'),
      'parts.jsx': lines(
        'export function One() { return <i />; }',
        'export function Two() { return <b />; }',
      ),
      'view.vue': '<template><p>a</p></template>\n',
      'widget.jsx': widget('i'),
    },
    {
      'a.css': lines('.b { color: blue; }', '.a { color: red; }', '.c { margin: 1px; }'),
      'body.js': lines("import a from 'a';", "import b from 'b';", 'a(b, 2);'),
      'broken.js': returning('one', 10) + returning('two', '2 + '),
      'dup.js': `${returning('dup', 2)}module.exports = { dup };\n`,
      'imports.js': lines(
        "import b from 'b';",
        "import c from 'c';",
        "import a from 'a';",
        'a(b);',
      ),
      'index.html':
        '<!doctype html>\n<html><body><p>b</p><script src="b.js"></script></body></html>',
      'many.js': returning('many', 2) + returning('many', 30),
      'old.js': null,
      'new.ts': typed(3),
      'page.jsx': lines(
        partsImport,
        'export function Page() {',
        '  return <p><One /><Two /></p>;',
        '}',
      ),
      'view.vue': '<template><p>b</p></template>\n',
      'widget.jsx': widget('b'),
    },
  );

describe('the inputs in another order (AC21)', { timeout: 60_000 }, () => {
  it('give the same bytes, sorted by key, change and IDs', async () => {
    const comparison = await compareAll();
    const { changes, evidence } = comparison;

    expect(changes.changedEntities.map(entry)).toEqual([
      'modified a.css|file|a.css: rule-order',
      'modified a.css|selector|.c: style',
      // Its imports are the same, so another order of their records must not count.
      'modified body.js|file|body.js: body',
      'modified broken.js|file|broken.js: [syntax-error]',
      'modified broken.js|function|one: body',
      'modified dup.js|file|dup.js: exports',
      // Two entries with one key: the first `dup` of base, and the second, now the first.
      'deleted dup.js|function|dup:',
      'modified dup.js|function|dup: exports',
      'modified imports.js|file|imports.js: imports',
      'modified index.html|document|index.html: markup resource-links',
      'modified many.js|function|many#2: body',
      'deleted many.js|function|many#3:',
      'modified new.ts|file|new.ts: renamed',
      'modified new.ts|function|total: body',
      'modified page.jsx|component|Page: component-use markup',
      'modified widget.jsx|component|Widget: member',
      'modified widget.jsx|method|Widget.render: markup',
    ]);
    expect(changes.limitations.map(({ code, path }: Limitation) => [code, path])).toEqual([
      ['CHANGE_NOT_FULLY_ANALYZED', 'broken.js'],
      ['CHANGE_NOT_FULLY_ANALYZED', 'view.vue'],
    ]);

    const want = JSON.stringify([changes, evidence]);
    const same: Order = (items) => [...items];
    const orders: [string, Order, Order][] = [
      ['both reversed', reversed, reversed],
      ['base reversed', reversed, same],
      ['head reversed', same, reversed],
      ...[1, 7, 99].map((seed): [string, Order, Order] => [
        `seed ${seed}`,
        shuffledBy(seed),
        shuffledBy(seed + 1),
      ]),
    ];
    for (const [name, ofBase, ofHead] of orders) {
      expect(await resultOf(comparison, ofBase, ofHead), name).toBe(want);
    }
  });
});
