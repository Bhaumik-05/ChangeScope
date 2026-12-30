import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F07 T2: the links from a class to its own methods (F04 AC17, decision 0005). Every expected link
// is worked out by hand from the sample.

const lines = (...text: string[]) => `${text.join('\n')}\n`;

/** Every `member` link of one file, without its path: `source -> target @ line:text`. */
async function members(path: string, ...text: string[]) {
  const { links, output } = await resolve([file(path, lines(...text))]);
  const found = output.dependencies.filter((d) => d.rule === 'member');
  for (const each of found) {
    expect(each).toMatchObject({ type: 'REFERENCES', status: 'resolved' });
  }
  return links
    .filter((link) => link.includes(' member @ '))
    .map((link) => link.replace('REFERENCES ', '').replaceAll(`${path}|`, ''))
    .map((link) => link.replace(' member @ ', ' @ '));
}

describe('the links of a class to its own methods (F04 AC17)', () => {
  it('links a class component to its constructor, `render` and function-valued field', async () => {
    expect(
      await members(
        'panel.tsx',
        "import { Component } from 'react';",
        'export class Panel extends Component {',
        '  state = { open: false };',
        '  constructor(props) { super(props); }',
        '  toggle = () => this.setState({});',
        '  render() { return <p />; }',
        '}',
      ),
    ).toEqual([
      'component|Panel -> method|Panel.constructor @ 4:constructor(props) { super(props); }',
      'component|Panel -> method|Panel.render @ 6:render() { return <p />; }',
      'component|Panel -> method|Panel.toggle @ 5:toggle = () => this.setState({})',
    ]);
  });

  it('links a class component to its accessors, static and private methods', async () => {
    const found = await members(
      'panel.jsx',
      "import React from 'react';",
      'class Panel extends React.Component {',
      '  get size() { return 1; }',
      '  set size(value) {}',
      '  static from() {}',
      '  #hide() {}',
      '}',
    );

    expect(found.map((link) => link.split(' @ ')[1])).toEqual([
      '6:#hide() {}',
      '5:static from() {}',
      '3:get size() { return 1; }',
      '4:set size(value) {}',
    ]);
  });

  it('links an ordinary class to its constructor only', async () => {
    expect(
      await members(
        'svc.js',
        'export class Svc {',
        '  constructor() { this.a = 1; }',
        '  load() {}',
        '  save = () => {};',
        '}',
        'export class Plain { load() {} }',
      ),
    ).toEqual(['class|Svc -> method|Svc.constructor @ 2:constructor() { this.a = 1; }']);
  });

  it('takes the implementation of an overloaded constructor, whatever modifier it has', async () => {
    expect(
      await members(
        'svc.ts',
        'export class Svc {',
        '  private constructor();',
        '  private constructor(a?: string) {}',
        '}',
      ),
    ).toEqual(['class|Svc -> method|Svc.constructor @ 3:private constructor(a?: string) {}']);
  });

  it('takes a quoted constructor, and not a static or computed method of that name', async () => {
    expect(await members('q.js', "class Quoted { 'constructor'() {} }")).toEqual([
      "class|Quoted -> method|Quoted.constructor @ 1:'constructor'() {}",
    ]);
    expect(await members('s.js', 'class Still { static constructor() {} }')).toEqual([]);
    expect(await members('c.js', "class Computed { ['constructor']() {} }")).toEqual([]);
  });

  it('keeps two classes of one name apart', async () => {
    expect(
      await members(
        'two.js',
        'export function one() {',
        '  class Box { constructor() { this.a = 1; } }',
        '}',
        'export class Box { constructor() { this.b = 2; } }',
        'export class Box { constructor() { this.c = 3; } }',
      ),
    ).toEqual([
      'class|Box -> method|Box.constructor @ 4:constructor() { this.b = 2; }',
      'class|Box#2 -> method|Box.constructor#2 @ 5:constructor() { this.c = 3; }',
      'class|one.Box -> method|one.Box.constructor @ 2:constructor() { this.a = 1; }',
    ]);
  });

  it('gives the methods of a class nested in a method to the nested class', async () => {
    expect(
      await members(
        'nest.jsx',
        "import { Component } from 'react';",
        'export class Outer extends Component {',
        '  render() {',
        '    class Inner { constructor() {} load() {} }',
        '    return new Inner();',
        '  }',
        '}',
      ),
    ).toEqual([
      'class|Outer.render.Inner -> method|Outer.render.Inner.constructor @ 4:constructor() {}',
      [
        'component|Outer -> method|Outer.render @ 3:render() {',
        '    class Inner { constructor() {} load() {} }',
        '    return new Inner();',
        '  }',
      ].join('\n'),
    ]);
  });

  it.each([
    ['a variable', 'const Svc = class { constructor() {} };', 'Svc'],
    ['a variable, with a name of its own', 'const Svc = class Own { constructor() {} };', 'Svc'],
    ['a variable, in parentheses', 'const Svc = (class Own { constructor() {} });', 'Svc'],
    ['a default export', 'export default class { constructor() {} }', 'default'],
    ['a default export in parentheses', 'export default (class { constructor() {} });', 'default'],
    ['`module.exports`', 'module.exports = class { constructor() {} };', 'default'],
    ['`exports.x`', 'exports.Svc = class Own { constructor() {} };', 'Svc'],
    ['both', 'const Svc = module.exports = class { constructor() {} };', 'Svc'],
  ])('finds the class that is written as %s', async (_form, text, name) => {
    expect(await members('form.js', text)).toEqual([
      `class|${name} -> method|${name}.constructor @ 1:constructor() {}`,
    ]);
  });

  it('counts a decorator and a byte order mark as F03 does', async () => {
    const text = '\uFEFF@sealed\nexport class Svc { constructor(@inject() a: string) {} }\n';
    const { links } = await resolve([file('bom.ts', text)]);

    expect(links).toEqual([
      'REFERENCES bom.ts|class|Svc -> bom.ts|method|Svc.constructor member @ 2:constructor(@inject() a: string) {}',
    ]);
  });

  it('gives no link for a class with no entity', async () => {
    expect(
      await members(
        'memo.jsx',
        "import { Component, memo } from 'react';",
        'export const Panel = memo(class extends Component { render() { return null; } });',
      ),
    ).toEqual([]);
  });
});
