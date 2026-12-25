import { EntitySchema } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

async function parse(text: string) {
  const result = await parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [{ path: 'a.html', package: '.', layer: 'client', fileType: 'html', text }],
  });
  for (const entity of result.entities) EntitySchema.parse(entity);
  return result;
}

async function hash(text: string): Promise<string | undefined> {
  return (await parse(text)).entities[0]?.contentHash;
}

const page = [
  '<!doctype html>',
  '<html lang="en"><head>',
  '  <link rel="stylesheet" href="./src/styles.css">',
  '  <link rel="icon" href="icon.ico">',
  '  <script type="module" src="./src/main.jsx"></script>',
  '</head><body>',
  '  <div id="root" class="wide  tall"></div>',
  "  <p class=note id='x'>Hello <b>big</b> world</p>",
  '  <pre>  two',
  '  lines</pre>',
  '  <script>start()</script>',
  '</body></html>',
  '',
].join('\n');

/** Where `value` is written on a line of the page, counting both from 1. */
function at(line: number, value: string) {
  const column = (page.split('\n')[line - 1]?.indexOf(value) ?? -1) + 1;
  return { startLine: line, startColumn: column, endLine: line, endColumn: column + value.length };
}

describe('HTML (AC12)', () => {
  it('has one document entity', async () => {
    const { entities } = await parse(page);

    expect(entities.map((e) => [e.kind, e.name])).toEqual([['document', 'a.html']]);
  });

  it('records scripts, stylesheets, ids and classes with their ranges', async () => {
    const { files } = await parse(page);

    expect(files[0]?.references).toEqual(
      (
        [
          ['stylesheet', './src/styles.css', 3],
          ['script', './src/main.jsx', 5],
          ['id', 'root', 7],
          ['class', 'wide', 7],
          ['class', 'tall', 7],
          ['class', 'note', 8],
          ['id', 'x', 8],
        ] as const
      ).map(([type, value, line]) => ({ type, value, range: at(line, value) })),
    );
  });

  it('records no value that a template fills in', async () => {
    const { files } = await parse(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the sample is source code.
      '<div id="{{ id }}" class="a <%= b %> ${c} d-{{ e }}"></div>\n<script src="{{ s }}"></script>\n',
    );

    expect(files[0]?.references.map((r) => [r.type, r.value])).toEqual([
      ['class', 'a'],
      ['script', undefined],
    ]);
  });

  it('reports inline code once for the file', async () => {
    const { limitations } = await parse(
      '<script>a()</script><style>b {}</style><div onclick="c()"></div>\n',
    );

    expect(limitations).toEqual([
      { code: 'INLINE_CODE_NOT_ANALYZED', message: expect.any(String), path: 'a.html' },
    ]);
  });

  it.each(['<script>a()</script>', '<style>p {}</style>', '<p ONCLICK="a()"></p>'])(
    'reports %s',
    async (text) => {
      expect((await parse(text)).limitations.map((l) => l.code)).toEqual([
        'INLINE_CODE_NOT_ANALYZED',
      ]);
    },
  );

  it('reports nothing for a loaded script or an empty one', async () => {
    const { limitations } = await parse(
      '<script src="a.js"></script><script> </script><style></style><p data-onclick="1"></p>\n',
    );

    expect(limitations).toEqual([]);
  });
});

describe('the hash of a document (AC9)', () => {
  it('ignores layout, comments, quotes, the case of tags and line endings', async () => {
    const other = `<!DOCTYPE html>
<HTML lang=en>
<head><link rel='stylesheet' href='./src/styles.css'/>
<link rel="icon" href="icon.ico" />
<script type="module" src="./src/main.jsx"></script></head>
<!-- A comment. -->
<body>
<div id="root" class="wide tall"></div>
<p class="note" id="x">
  Hello   <b>big</b>
  world
</p>
<pre>  two
  lines</pre>
<script>start()</script>
</body>
</HTML>`;

    expect(await hash(other)).toBe(await hash(page));
    expect(await hash(page.replaceAll('\n', '\r\n'))).toBe(await hash(page));
  });

  it.each([
    ['a space inside <pre>', '  two', ' two'],
    ['a space between words', 'Hello <b>', 'Hello<b>'],
    ['the text', 'world', 'there'],
    ['an attribute value', 'icon.ico', 'other.ico'],
    ['an attribute', ' id="root"', ''],
    ['the inline script', 'start()', 'stop()'],
  ])('sees a change of %s', async (_name, from, to) => {
    expect(page).toContain(from);
    expect(await hash(page.replace(from, to))).not.toBe(await hash(page));
  });

  it('sees the space between two inline elements', async () => {
    expect(await hash('<i>a</i> <i>b</i>')).not.toBe(await hash('<i>a</i><i>b</i>'));
  });

  it('sees spaces inside <textarea>', async () => {
    expect(await hash('<textarea>a  b</textarea>')).not.toBe(
      await hash('<textarea>a b</textarea>'),
    );
  });
});
