import { EntitySchema } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';
import { buildCallableEntity } from '../../src/parse/callable.ts';
import { loadParsers } from '../../src/parse/grammars.ts';
import { lineIndex } from '../../src/parse/positions.ts';

const commitSha = 'a'.repeat(40);
const file = {
  path: 'a.ts',
  package: '.',
  layer: 'server',
  fileType: 'ts',
  text: '',
} as const;

/** The entity of the inline handler of a route, as F11 will ask for it. */
async function handler(source: string) {
  const tree = (await loadParsers()).get('typescript')?.parse(source);
  const fn = tree?.rootNode.descendantsOfType('arrow_function')[0];
  if (!fn) throw new Error('No arrow function in the sample.');
  return buildCallableEntity(
    { commitSha, file, text: source, rangeAt: lineIndex(source) },
    { kind: 'function', name: 'POST /x', qualifiedName: 'POST /x', exported: false, fn },
  );
}

const parameters = "(req: Request, { id = 'abc123' }: Body): Promise<void>";
const body = `{
  if (req.a && id) { return; }
  items.forEach((i) => (i ? save(i) : null));
}`;
const route = `router.post('/x', async ${parameters} => ${body});\n`;

describe('an entity built from a callable node (AC18)', () => {
  it('has the signature and complexity of a declared function', async () => {
    const built = await handler(route);
    const { entities } = await parseSources({
      commitSha,
      packages: [],
      files: [{ ...file, text: `async function create${parameters} ${body}\n` }],
    });
    const declared = entities.find((e) => e.kind === 'function');

    expect(built.signature).toEqual(declared?.signature);
    expect(built.complexity).toBe(declared?.complexity);
    expect(built.complexity).toBe(4);
  });

  it('is a valid entity with the range of the node', async () => {
    const built = await handler(route);

    expect(EntitySchema.parse(built)).toEqual(built);
    expect(built.key).toBe('.|a.ts|function|POST /x');
    expect(built.range).toEqual({ startLine: 1, startColumn: 19, endLine: 4, endColumn: 2 });
  });

  it('keeps its hash with another layout and comments', async () => {
    const other = route.replace('{\n  if', '{ // why\n\n      if').replace(';\n}', '\n}');

    expect(other).not.toBe(route);
    expect((await handler(other)).contentHash).toBe((await handler(route)).contentHash);
  });

  it.each([
    ['a parameter', 'req: Request', 'request: Request'],
    ['a default', 'abc123', 'xyz'],
    ['the body', 'save(i)', 'drop(i)'],
  ])('changes its hash with %s', async (_name, from, to) => {
    const changed = await handler(route.replace(from, to));

    expect(changed.contentHash).not.toBe((await handler(route)).contentHash);
  });
});
