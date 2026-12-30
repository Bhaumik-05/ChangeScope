import { describe, expect, it } from 'vitest';
import { analyze, linked, rowsIn } from './helpers.ts';

// F07, found by verification: graphs whose shape made the analysis take minutes or all memory
// (NFR-03). Each takes about a second; before the repair each took more than 20.

const count = 20_000;
const named = (i: number) => `n${String(i).padStart(5, '0')}`;
/** `n00001 -> n00000`, `n00002 -> n00001` and so on. */
const chain = Array.from({ length: count }, (_, i) => `${named(i + 1)} -> ${named(i)}`);

describe('a large graph', { timeout: 10_000 }, () => {
  it('that is far deeper than the limit makes no paths beyond it', () => {
    const { impacts, limitations } = analyze(linked(chain, [named(0)]));

    expect(rowsIn('base', impacts)).toHaveLength(10);
    expect(rowsIn('head', impacts)).toHaveLength(10);
    expect(limitations.map(({ code }) => code)).toEqual([
      'IMPACT_DEPTH_LIMIT',
      'IMPACT_DEPTH_LIMIT',
    ]);
  });

  it('below many changed entities is not walked for each of them', () => {
    const changed = Array.from({ length: 1000 }, (_, i) => `changed${i}`);
    const links = [...chain, ...changed.map((name) => `${name} -> ${named(count)}`)];

    expect(analyze(linked(links, changed))).toEqual({ impacts: [], affected: [], limitations: [] });
  });

  it('between many changed entities and a far one is not walked for each of them', () => {
    const changed = Array.from({ length: 1000 }, (_, i) => `changed${i}`);
    const links = [...chain, ...changed.map((name) => `${name} -> ${named(count)}`)];
    const { impacts } = analyze(linked(links, [...changed, named(0)]));

    expect(rowsIn('base', impacts)).toHaveLength(10);
    expect(impacts.at(-1)).toMatchObject({ distance: 10, truncated: true });
  });
});
