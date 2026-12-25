import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

async function parse(path: string, text: string) {
  return parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [
      {
        path,
        package: '.',
        layer: 'unclassified' as const,
        fileType: path.split('.').pop() ?? '',
        text,
      },
    ],
  });
}

/** `imported.member.member>local` for each bound name; no `>` when nothing holds it. */
async function bound(text: string) {
  const { files } = await parse('a.js', `${text}\n`);
  return (files[0]?.imports ?? []).flatMap((record) =>
    record.names.map((n) => {
      const read = [n.imported, ...(n.members ?? [])].join('.');
      return n.local === undefined ? read : `${read}>${n.local}`;
    }),
  );
}

describe('what a require or import() reads (AC13)', () => {
  it.each([
    // The rows of the spec.
    ["const m = require('m');", ['*>m']],
    ["const u = require('./models').User;", ['User>u']],
    ["const { ObjectId } = require('mongoose').Types;", ['Types.ObjectId>ObjectId']],
    ["const { models: { User } } = require('./db');", ['models.User>User']],
    ["app.use(require('./routes').api);", ['api']],
    ["const r = require('express').Router();", ['Router']],
    // Other ways of writing them.
    ["const id = require('mongoose').Types.ObjectId;", ['Types.ObjectId>id']],
    ["const id = require('mongoose')['Types']['ObjectId'];", ['Types.ObjectId>id']],
    ["const { a: { b: c = 1 }, d, ...e } = require('m').x;", ['x.a.b>c', 'x.d>d', 'x>e']],
    ["const { a, ...rest } = require('m');", ['a>a', '*>rest']],
    ["const x = (await import('m')).a.b;", ['a.b>x']],
    ["const { a } = await import('m');", ['a>a']],
    ["new (require('./models').User)();", ['User']],
    ["module.exports = require('./models').User;", ['User']],
    ["require('dotenv').config();", ['config']],
    ["const { a } = require('m').build();", ['build']],
  ])('reads %s', async (text, expected) => {
    expect(await bound(text)).toEqual(expected);
  });

  it.each([
    "require('m');",
    "require('m')();",
    'const x = require("m")[key];',
    "const x = require('m').a[key].b;",
    "import('./page').then((m) => m.run());",
    "const x = import('m').then;",
    "const Page = React.lazy(() => import('./page'));",
  ])('reads no name in %s', async (text) => {
    expect(await bound(text)).toEqual([]);
  });
});

describe('the name of a style rule (AC9)', () => {
  const names = async (text: string) =>
    (await parse('a.css', `${text}\n`)).entities
      .filter((e) => e.kind === 'style-rule')
      .map((e) => e.name);
  const facts = async (text: string) =>
    (await parse('a.css', `${text}\n`)).entities.map((e) => `${e.key} ${e.contentHash}`).sort();

  it.each([
    ['a>b', 'a > b'],
    ['a  +b ~ c', 'a + b ~ c'],
    ['h1,h2 ,h3', 'h1, h2, h3'],
    ['ul\n  li', 'ul li'],
    ["input[ type = 'text' ]", 'input[type="text"]'],
    ['a[rel=next]', 'a[rel="next"]'],
    ['a[title="x > y, z"]', 'a[title="x > y, z"]'],
    ['li:nth-child( 2n + 1 )', 'li:nth-child( 2n + 1 )'],
    ['p:not(a,b>i) :hover', 'p:not(a, b > i) :hover'],
    ['a /* c */ b', 'a b'],
  ])('writes %j one way', async (written, expected) => {
    expect(await names(`${written} { c: d }`)).toEqual([expected]);
  });

  it.each([
    ['a > b { c: d }', 'a>b{c:d}'],
    ['h1,\nh2 { c: d }', 'h1,h2{c:d}'],
    ['input[type="text"] { c: d }', "input[type='text']{c:d}"],
    ['input[type="text"] { c: d }', 'input[type=text]{c:d}'],
  ])('keeps key and hash from %j to %j', async (before, after) => {
    expect(await facts(after)).toEqual(await facts(before));
  });
});

describe('new without arguments (AC9)', () => {
  const hashOfA = async (value: string) =>
    (await parse('a.js', `const a = ${value};\n`)).entities.find((e) => e.name === 'a')
      ?.contentHash;

  it.each([
    ['new Foo', 'new Foo()'],
    ['(new Foo).bar', 'new Foo().bar'],
    ['new a.B', 'new a.B( /* none */ )'],
  ])('hashes %s like %s', async (without, with_) => {
    expect(await hashOfA(without)).toBe(await hashOfA(with_));
  });

  it.each([
    ['new Foo', 'new Foo(1)'],
    ['new Foo', 'Foo()'],
    ['new Foo.bar', 'new Foo().bar'],
    ['new Foo', 'new Foo()()'],
  ])('keeps %s apart from %s', async (a, b) => {
    expect(await hashOfA(a)).not.toBe(await hashOfA(b));
  });
});
