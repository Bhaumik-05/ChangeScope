import { describe, expect, it } from 'vitest';
import { file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T4: definitions on a parameter of the type `typeof import('mongoose')`. AC30.

const shape = `import { Schema } from 'mongoose';\nexport const userSchema = new Schema({});\n`;
const body = `{ return mongoose.models.User || mongoose.model('User', userSchema); }`;

describe('a lookup on such a parameter (AC30)', () => {
  const make = file(
    'm.ts',
    `import { userSchema } from './shape';\nexport function make(mongoose: typeof import('mongoose')) ${body}`,
  );

  it.each([
    ['a parameter', `mongoose: typeof import('mongoose')`],
    ['a destructured one', `{ mongoose }: { mongoose: typeof import('mongoose') }`],
  ])('is inferred, for %s', async (_, parameter) => {
    const { links, unresolved, keys } = await indexed([
      make,
      file('shape.ts', shape),
      file(
        'u.ts',
        `export function go(${parameter}) {
  const User = mongoose.models.User;
  return User.find();
}`,
      ),
    ]);

    expect(keys('model')).toEqual(['m.ts|model|User']);
    expect(links.filter((l) => l.startsWith('u.ts'))).toEqual([
      'u.ts|function|go READS m.ts|model|User model-name inferred @ 3:User.find()',
    ]);
    expect(unresolved).toEqual([]);
  });

  it.each(['mongoose', 'mongoose: any', `mongoose: typeof import('joi')`])(
    'is none for the parameter `%s`',
    async (parameter) => {
      const { links } = await indexed([
        make,
        file('shape.ts', shape),
        file('u.ts', `export const go = (${parameter}) => mongoose.models.User.find();`),
      ]);

      expect(links.filter((l) => l.startsWith('u.ts'))).toEqual([]);
    },
  );
});

describe('a parameter typed as the package (AC30)', () => {
  it.each<[string, string, Record<string, string>?]>([
    ['a parameter', `export function make(mongoose: typeof import('mongoose')) ${body}`],
    [
      'a destructured parameter',
      `export function make({ mongoose }: { mongoose: typeof import('mongoose') }) ${body}`,
    ],
    [
      'one that is given another name',
      `export function make({ db: mongoose }: { id: string; db: typeof import('mongoose') }) ${body}`,
    ],
    [
      'a named type',
      `interface Deps { mongoose: typeof import('mongoose') }
export function make({ mongoose }: Deps) ${body}`,
    ],
    [
      'a named type of another file',
      `import type { Deps } from './deps';
export const make = ({ mongoose }: Deps) => ${body}`,
      { 'deps.ts': `export type Deps = { mongoose: typeof import('mongoose') };` },
    ],
  ])('gives a model, through %s', async (_, text, others = {}) => {
    const { keys, links } = await indexed([
      file('m.ts', `import { userSchema } from './shape';\n${text}`),
      file('shape.ts', shape),
      ...Object.entries(others).map(([path, other]) => file(path, other)),
    ]);

    expect(keys('model')).toEqual(['m.ts|model|User']);
    expect(links.filter((l) => l.includes('USES_SCHEMA'))).toEqual([
      `m.ts|model|User USES_SCHEMA shape.ts|schema|userSchema model-schema resolved @ ${text.split('\n').length + 1}:userSchema`,
    ]);
    expect(links.filter((l) => l.includes('REFERENCES shape.ts'))).toEqual([]);
  });

  it.each([
    ['no type', `export function make(mongoose) ${body}`],
    ['another type', `export function make(mongoose: any) ${body}`],
    ['the type of another package', `export function make(mongoose: typeof import('joi')) ${body}`],
    [
      'a type of the package',
      `export function make(mongoose: import('mongoose').Mongoose) ${body}`,
    ],
    [
      'an object whose member has another type',
      `export function make({ mongoose }: { mongoose: any; db: typeof import('mongoose') }) ${body}`,
    ],
    [
      'the rest of an object',
      `export function make({ id, ...mongoose }: { id: string; mongoose: typeof import('mongoose') }) ${body}`,
    ],
    [
      'an object that is not destructured',
      `export function make(d: { mongoose: typeof import('mongoose') }) { return d.mongoose.model('User', userSchema); }`,
    ],
  ])('gives none for %s', async (_, text) => {
    const { keys, links } = await indexed([
      file('m.ts', `import { userSchema } from './shape';\n${text}`),
      file('shape.ts', shape),
    ]);

    expect(keys('model')).toEqual([]);
    expect(links.filter((l) => l.includes('USES_SCHEMA'))).toEqual([]);
  });
});
