import type { UnresolvedReference } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import type { ImpactInput } from '../../src/index.ts';
import { lines } from '../change/helpers.ts';
import { createRepo } from '../helpers/git-repo.ts';
import { reversed, shuffledBy } from '../helpers/reorder.ts';
import { HEAD, linked, withReferences } from '../impact/helpers.ts';
import { reportOf, reportOfInput } from './helpers.ts';

// F08 T8: the entities that a report refers to (AC15) and the unresolved references of head (AC16).
// Every expected list is worked out by hand. `reportOf` also checks, for each report, that its
// entities are exactly those whose ID appears in the rest of it.

const namesOf = (entities: readonly { name: string }[]) => entities.map(({ name }) => name);
const headId = (name: string) => `${HEAD}:${name}`;
const missingOf = (report: ReturnType<typeof reportOfInput>) =>
  report.limitations.filter(({ code }) => code === 'DANGLING_DEPENDENCY');

describe('the entities of a report (AC15)', () => {
  it('are those that it refers to, each in the list of its revision', () => {
    const input = withReferences(
      linked(
        ['page -> user', 'user -> changed', 'apart -> lone'],
        ['changed'],
        ['api -> user', 'user -> changed', 'apart -> lone', 'one -> lone', 'two -> lone'],
      ),
      ['old ? user apart'],
      ['caller ? two one'],
    );
    const report = reportOfInput(input);

    expect(report.impacts.map(({ entityId, revision }) => [revision, entityId.slice(41)])).toEqual([
      ['base', 'user'],
      ['base', 'page'],
      ['head', 'user'],
      ['head', 'api'],
    ]);
    // Neither has `lone` or `apart`, and the unresolved reference of `old` is not listed.
    expect(namesOf(report.baseEntities)).toEqual(['changed', 'page', 'user']);
    expect(namesOf(report.headEntities)).toEqual([
      'api',
      'caller',
      'changed',
      'one',
      'two',
      'user',
    ]);
    expect(report.unresolvedReferences).toEqual([
      {
        sourceId: headId('caller'),
        reason: 'ambiguous',
        range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 6 },
        candidateTargetIds: [headId('one'), headId('two')],
      },
    ]);
    expect(missingOf(report)).toEqual([]);
  });

  it('leave out candidates that the index does not have, with one limitation a reference', () => {
    const report = reportOfInput(
      withReferences(
        linked(['user -> changed'], ['changed']),
        ['caller ? absent'],
        ['caller ? user', 'caller ? gone user lost', 'caller ? gone'],
      ),
    );

    expect(report.unresolvedReferences.map((each) => each.candidateTargetIds)).toEqual([
      [headId('user')],
      [headId('user')],
      [],
    ]);
    expect(namesOf(report.headEntities)).toEqual(['caller', 'changed', 'user']);
    expect(missingOf(report)).toEqual(
      [2, 3].map((line) => ({
        code: 'DANGLING_DEPENDENCY',
        message: expect.stringMatching(/candidate/),
        path: 'caller.js',
        range: { startLine: line, startColumn: 1, endLine: line, endColumn: 6 },
        revisions: ['head'],
      })),
    );
  });
});

describe('the order of unresolved references', () => {
  const at = (startLine: number) => ({
    startLine,
    startColumn: 1,
    endLine: startLine,
    endColumn: 6,
  });
  const reference = (
    source: string,
    line: number,
    text: string,
    reason: string,
    ...candidates: string[]
  ): UnresolvedReference => ({
    sourceId: headId(source),
    expression: { text, truncated: false },
    reason,
    range: at(line),
    candidateTargetIds: candidates.map(headId),
  });
  // By source, range and expression as in the index, then by reason and candidates.
  const sorted = [
    reference('a', 2, 'z()', 'ambiguous', 'a', 'b'),
    reference('a', 10, 'x()', 'unknown', 'b'),
    reference('a', 10, 'y()', 'ambiguous', 'a'),
    reference('a', 10, 'y()', 'ambiguous', 'a', 'b'),
    reference('a', 10, 'y()', 'ambiguous', 'b'),
    reference('a', 10, 'y()', 'missing', 'a'),
    reference('b', 1, 'x()', 'ambiguous', 'a'),
  ];

  it('is that of the index, whatever the order of the input', () => {
    const input = linked(['a -> b'], ['b']);
    const reportWith = (unresolvedReferences: UnresolvedReference[]) => {
      const { head } = input;
      const changed: ImpactInput = {
        ...input,
        head: { ...head, index: { ...head.index, unresolvedReferences } },
      };
      return reportOfInput(changed).unresolvedReferences;
    };
    const expected = sorted.map(({ expression: _, ...each }) => each);

    for (const order of [reversed, shuffledBy(1), shuffledBy(2), shuffledBy(3)]) {
      const mixed = order(sorted).map((each) => ({
        ...each,
        candidateTargetIds: order(each.candidateTargetIds),
      }));
      expect(reportWith(mixed)).toEqual(expected);
    }
  });
});

describe('the unresolved references of real code (AC15, AC16)', { timeout: 60_000 }, () => {
  it('are all of head, such as an import of an old path, and none that only base has', async () => {
    const repo = createRepo();
    try {
      const add = lines('export function add(a, b) {', '  return a + b;', '}');
      const save = (name: string) => lines(`export class ${name} {`, '  save() { return 1; }', '}');
      const base = repo.commit('main', {
        'old.js': add,
        'main.js': lines("import { add } from './old.js';", 'add(1, 2);'),
        'other.js': lines("import './gone.js';", 'console.log(1);'),
        'cart.js': save('Cart'),
        'order.js': save('Order'),
        'use.js': 'export function store(x) { return x.save(); }\n',
      });
      const head = repo.commit('main', {
        'old.js': null,
        'new.js': add,
        'other.js': 'console.log(1);\n',
      });
      const report = await reportOf(repo.path, base, head);

      const file = (name: string) => `${head}:.|${name}|file|${name}`;
      const from = (sourceId: string) =>
        report.unresolvedReferences.filter((each) => each.sourceId === sourceId);
      expect(from(file('main.js'))).toContainEqual(
        expect.objectContaining({ reason: 'module-not-found', candidateTargetIds: [] }),
      );
      expect(from(file('other.js'))).toEqual([]);
      expect(from(`${head}:.|use.js|function|store`)).toMatchObject([
        {
          candidateTargetIds: [
            `${head}:.|cart.js|method|Cart.save`,
            `${head}:.|order.js|method|Order.save`,
          ],
        },
      ]);
    } finally {
      repo.remove();
    }
  });
});
