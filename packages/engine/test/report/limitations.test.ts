import type { Limitation } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import type { ImpactInput } from '../../src/index.ts';
import { lines } from '../change/helpers.ts';
import { createRepo } from '../helpers/git-repo.ts';
import { linked, withReferences } from '../impact/helpers.ts';
import { pointsByCode } from '../score/helpers.ts';
import { reportOf, reportOfInput } from './helpers.ts';

// F08 T9: the limitations of a report, each with its revisions (AC17), and scores that they do not
// change (AC14). Every expected list is worked out by hand from "Limitations" of the spec.

const syntaxError = (line: number): Limitation => ({
  code: 'PARSE_ERROR',
  message: 'Syntax error.',
  path: 'broken.js',
  range: { startLine: line, startColumn: 1, endLine: line, endColumn: 5 },
});

/** Adds diagnostics to the indexes of a comparison. */
function withDiagnostics(input: ImpactInput, inBase: Limitation[], inHead: Limitation[]) {
  const { base, head } = input;
  return {
    ...input,
    base: { ...base, index: { ...base.index, diagnostics: inBase } },
    head: { ...head, index: { ...head.index, diagnostics: inHead } },
  };
}

/** None of these comparisons has a test file (F09). */
const noTestFiles = expect.objectContaining({ code: 'NO_TEST_FILES' });
const plain = linked(['user -> changed', 'page -> user', 'apart -> lone'], ['changed']);

describe('the revisions of a limitation (AC17)', () => {
  it('are both, once, for a diagnostic at the same place in base and head', () => {
    const report = reportOfInput(
      withDiagnostics(
        plain,
        [syntaxError(1), syntaxError(2)],
        // The same error at another place is another entry.
        [syntaxError(1), syntaxError(3), syntaxError(3)],
      ),
    );

    expect(report.limitations).toEqual([
      noTestFiles,
      { ...syntaxError(1), revisions: ['base', 'head'] },
      { ...syntaxError(2), revisions: ['base'] },
      { ...syntaxError(3), revisions: ['head'] },
    ]);
  });

  it('come after an equal entry without any, which is listed once', () => {
    const input = withDiagnostics(plain, [syntaxError(1)], []);
    const { diff, changes } = input;
    const report = reportOfInput({
      ...input,
      diff: { ...diff, limitations: [syntaxError(1)] },
      changes: { ...changes, limitations: [syntaxError(1)] },
    });

    expect(report.limitations).toEqual([
      noTestFiles,
      syntaxError(1),
      { ...syntaxError(1), revisions: ['base'] },
    ]);
  });

  it('are right in real code', { timeout: 60_000 }, async () => {
    const repo = createRepo();
    try {
      const core = (value: number) => `export function core() { return ${value}; }\n`;
      const base = repo.commit('main', {
        'package.json': '{ "name": "shop", "version": "1.0.0" }\n',
        'both.js': 'const x = ;\n',
        'fixed.js': 'const y = ;\n',
        'core.js': core(1),
        'user.js': lines(
          "import { core } from './core.js';",
          'export function user() { return core(); }',
        ),
      });
      const head = repo.commit('main', {
        'package.json': '{ "name": "shop", "version": "1.0.1" }\n',
        'fixed.js': 'const y = 1;\n',
        'core.js': core(2),
        // At distance 2, so only head is cut at a depth of 1.
        'page.js': lines(
          "import { user } from './user.js';",
          'export function page() { return user(); }',
        ),
      });
      const report = await reportOf(repo.path, base, head, { maxDepth: 1 });

      expect(
        report.limitations.map(({ code, path, revisions }) => [code, path, revisions]),
      ).toEqual([
        ['IMPACT_DEPTH_LIMIT', undefined, ['head']],
        ['NO_TEST_FILES', undefined, undefined],
        ['PARSE_ERROR', 'both.js', ['base', 'head']],
        ['CHANGE_NOT_FULLY_ANALYZED', 'fixed.js', undefined],
        ['PARSE_ERROR', 'fixed.js', ['base']],
        ['CONFIG_CHANGED', 'package.json', undefined],
      ]);
    } finally {
      repo.remove();
    }
  });
});

describe('the scores (AC14)', () => {
  it('are the same with an unresolved reference and a diagnostic, which are listed', () => {
    const before = reportOfInput(plain);
    // `lone` may call the changed entity. If that counted, there would be two direct dependents.
    const after = reportOfInput(
      withDiagnostics(
        withReferences(plain, ['lone ? changed']),
        [syntaxError(1)],
        [syntaxError(1)],
      ),
    );

    expect(pointsByCode(before.scoreFactors)).toMatchObject({
      AFFECTED_ENTITIES: [2, 1.4],
      DIRECT_DEPENDENTS: [1, 1.25],
    });
    expect(after.scoreFactors).toEqual(before.scoreFactors);
    expect(after.structuralImpactScore).toBe(before.structuralImpactScore);
    expect(after.heuristicRiskScore).toBe(before.heuristicRiskScore);
    expect(before.unresolvedReferences).toEqual([]);
    expect(after.unresolvedReferences).toHaveLength(1);
    expect(after.limitations).toContainEqual({
      ...syntaxError(1),
      revisions: ['base', 'head'],
    });
  });

  it.each([
    ['IMPACT_DEPTH_LIMIT', { maxDepth: 1 }],
    ['IMPACT_ENTITY_LIMIT', { maxEntities: 1 }],
  ])('are of what was found, beside %s', (code, limits) => {
    const report = reportOfInput(plain, limits);

    expect(pointsByCode(report.scoreFactors)).toMatchObject({
      AFFECTED_ENTITIES: [1, 0.7],
      IMPACT_DISTANCE: [1, 3.33],
    });
    expect(report.limitations).toEqual([
      expect.objectContaining({ code, revisions: ['base'] }),
      expect.objectContaining({ code, revisions: ['head'] }),
      noTestFiles,
    ]);
  });
});
