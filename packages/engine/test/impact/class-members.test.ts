import { describe, expect, it } from 'vitest';
import { compareFiles, lines } from '../change/helpers.ts';
import { analyze, rowsIn } from './helpers.ts';

// F07 T9: impact through a class component and a constructor (AC18, decision 0005). Every expected
// row is worked out by hand from the sample.

/** The changed entities, without package and path, and the rows, which are equal in both revisions. */
async function impactOf(base: Record<string, string>, head: Record<string, string>) {
  const input = await compareFiles(base, head);
  const { impacts, limitations } = analyze(input);
  const rows = rowsIn('base', impacts);
  expect(rowsIn('head', impacts)).toEqual(rows);
  expect(limitations).toEqual([]);
  const changed = input.changes.changedEntities.map(({ key }) => key.split('|').slice(2).join(' '));
  return { changed, rows, impacts };
}

describe('a class component (AC18)', { timeout: 60_000 }, () => {
  const label = (text: string) => `export function label() { return '${text}'; }\n`;
  const panel = (tag: string) =>
    lines(
      "import { Component } from 'react';",
      "import { label } from './label.js';",
      'export class Panel extends Component {',
      `  render() { return <${tag}>{label()}</${tag}>; }`,
      '}',
    );
  const files = {
    'label.js': label('a'),
    'Panel.jsx': panel('p'),
    'Page.jsx': lines(
      "import { Panel } from './Panel.jsx';",
      'export function Page() { return <Panel />; }',
    ),
  };

  it('is reached from a helper that its `render` calls, and so is its page', async () => {
    const { changed, rows, impacts } = await impactOf(files, { 'label.js': label('b') });

    expect(changed).toEqual(['function label']);
    expect(rows).toEqual([
      'Panel.jsx:Panel.render -> label.js:label (label.js:label)',
      'Panel.jsx:Panel -> Panel.jsx:Panel.render -> label.js:label (label.js:label)',
      'Page.jsx:Page -> Panel.jsx:Panel -> Panel.jsx:Panel.render -> label.js:label (label.js:label)',
    ]);
    // The last impact is the page in head. The link to the method has the range of the method.
    expect(impacts.at(-1)?.evidencePath.steps).toMatchObject([
      { type: 'CALLS', status: 'resolved' },
      {
        type: 'REFERENCES',
        status: 'resolved',
        rule: 'member',
        evidence: [{ startLine: 4, startColumn: 3, endLine: 4, endColumn: 40 }],
      },
      { type: 'RENDERS', status: 'resolved' },
    ]);
  });

  it('is caused by its own `render`, and its page by the component', async () => {
    const { changed, rows } = await impactOf(files, { 'Panel.jsx': panel('b') });

    expect(changed).toEqual(['component Panel', 'method Panel.render']);
    expect(rows).toEqual([
      'Page.jsx:Page -> Panel.jsx:Panel (Panel.jsx:Panel)',
      'Panel.jsx:Panel -> Panel.jsx:Panel.render (Panel.jsx:Panel.render)',
    ]);
  });
});

describe('an ordinary class (AC18)', { timeout: 60_000 }, () => {
  const service = (size: number, loaded: number) =>
    lines(
      'export class Service {',
      `  constructor() { this.size = ${size}; }`,
      `  load() { return ${loaded}; }`,
      '}',
    );
  const files = {
    'service.js': service(1, 1),
    'make.js': lines(
      "import { Service } from './service.js';",
      'export function make() { return new Service(); }',
    ),
  };

  it('is reached from its constructor, and so is what creates it', async () => {
    const { changed, rows } = await impactOf(files, { 'service.js': service(2, 1) });

    expect(changed).toEqual(['method Service.constructor']);
    expect(rows).toEqual([
      'service.js:Service -> service.js:Service.constructor (service.js:Service.constructor)',
      'make.js:make -> service.js:Service -> service.js:Service.constructor (service.js:Service.constructor)',
    ]);
  });

  it('is not reached from another method, nor is what creates it', async () => {
    const { changed, rows } = await impactOf(files, { 'service.js': service(1, 2) });

    expect(changed).toEqual(['method Service.load']);
    expect(rows).toEqual([]);
  });
});
