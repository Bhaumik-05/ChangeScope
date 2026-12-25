import { describe, expect, it, vi } from 'vitest';
import { parseSources } from '../../src/index.ts';

// No known file overflows the stack any more, so the overflow is made here.
vi.mock('../../src/parse/css.ts', () => ({
  cssEntities: () => {
    throw new RangeError('Maximum call stack size exceeded');
  },
}));

describe('a file that cannot be analyzed', () => {
  it('is reported, and the other files are kept (SRS §3.7)', async () => {
    const file = (path: string, fileType: string, text: string) => ({
      path,
      package: '.',
      layer: 'unclassified' as const,
      fileType,
      text,
    });
    const { entities, limitations, files } = await parseSources({
      commitSha: 'a'.repeat(40),
      packages: [],
      files: [file('a.css', 'css', '.a {}\n'), file('ok.js', 'js', 'function ok() {}\n')],
    });

    expect(limitations.map((l) => [l.code, l.path])).toEqual([['PARSE_ERROR', 'a.css']]);
    expect(files.map((f) => f.path)).toEqual(['ok.js']);
    expect(entities.map((e) => e.path)).toEqual(['ok.js', 'ok.js']);
  });
});
