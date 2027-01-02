import { describe, expect, it } from 'vitest';
import { lines } from '../../change/helpers.ts';
import { covered, file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T12: what gives no endpoint, and how it is reported. AC5.

const express = "const express = require('express');\nconst h = (req, res) => res.end();\n";

/** What `app.js` gives, with the limitations as `code message @ path line:text`. */
async function found(body: string, options: Parameters<typeof indexed>[1] = {}) {
  const text = express + body;
  const { keys, links, unresolved, index } = await indexed([file('app.js', text)], options);
  return {
    endpoints: keys('endpoint').map((key) => key.split('|').at(-1)),
    links,
    unresolved,
    limitations: index.diagnostics.map(
      ({ code, message, path, range }) =>
        `${code} ${message} @ ${path} ${range && covered(text, range)}`,
    ),
  };
}

describe('a path that cannot be read (AC5)', () => {
  it.each([
    ['is computed', 'config.path', 'config.path'],
    ['is a regular expression', '/^\\/x/', '/^\\/x/'],
    ['rests on the environment', 'process.env.X', 'process.env.X'],
    ['is only known in part', "'/x/' + config.id", "'/x/' + config.id"],
  ])('is reported once when that of a route %s', async (_, path, at) => {
    const { endpoints, unresolved, limitations } = await found(
      `const config = load();\nexpress().get(${path}, h);`,
    );

    expect(endpoints).toEqual([]);
    expect(unresolved).toEqual([`computed-route-path app.js|file|app.js @ 4:${at}`]);
    expect(limitations).toEqual([]);
  });

  it('belongs to the function around the call, and once to a route() chain', async () => {
    const { endpoints, unresolved } = await found(
      'const a = express();\nfunction add(name) { a.route(name).get(h).post(h); }',
    );

    expect(endpoints).toEqual([]);
    expect(unresolved).toEqual(['computed-route-path app.js|function|add @ 4:name']);
  });

  it('leaves the other paths of a list', async () => {
    const { endpoints, unresolved } = await found("express().get(['/a', /b/], h);");

    expect(endpoints).toEqual(['GET /a']);
    expect(unresolved).toEqual(['computed-route-path app.js|file|app.js @ 3:/b/']);
  });

  it.each([
    ['a member that cannot be read', 'config.prefix', ''],
    ['what an unknown call gave', 'prefix', "const prefix = config.get('prefix');\n"],
  ])('is reported for a mount with %s, and its routers count as mounted', async (_, path, made) => {
    const { endpoints, unresolved, limitations } = await found(
      `const config = load();\n${made}const r = express.Router();\nconst s = express.Router();\nr.use('/s', s);\ns.get('/x', h);\nexpress().use(${path}, r);`,
    );

    expect(endpoints).toEqual([]);
    expect(unresolved).toEqual([
      `computed-route-path app.js|file|app.js @ ${made ? 9 : 8}:${path}`,
    ]);
    expect(limitations).toEqual([]);
  });

  it('takes nothing from another mount of the router', async () => {
    const { endpoints, unresolved } = await found(
      "const a = express();\nconst r = express.Router();\nr.get('/x', h);\na.use(config.p, r);\na.use('/ok', r);",
    );

    expect(endpoints).toEqual(['GET /ok/x']);
    expect(unresolved).toEqual(['computed-route-path app.js|file|app.js @ 6:config.p']);
  });
});

describe('a router that nothing mounts (AC5)', () => {
  const body = lines(
    'const r = express.Router();',
    'const s = express.Router();',
    "r.get('/a', h);",
    "r.route('/b').get(h).post(h);",
    "// express().use('/api', r);",
    "s.use('/r', r);",
  );

  it('is reported once with the number of its route calls, where it is made', async () => {
    const { endpoints, unresolved, limitations } = await found(body);

    expect(endpoints).toEqual([]);
    expect(unresolved).toEqual([]);
    expect(limitations).toEqual([
      'ROUTER_NOT_MOUNTED No application is found that mounts this router. Route calls: 3. @ app.js 3:express.Router()',
    ]);
  });

  it('leaves its file the links of F04', async () => {
    const { links } = await found(body);

    expect(links).toContain(
      'app.js|file|app.js REFERENCES app.js|function|h reference resolved @ 5:h, 6:h, 6:h',
    );
  });

  it('is not reported without a route call', async () => {
    const { limitations } = await found('const r = express.Router();\nr.use(h);');

    expect(limitations).toEqual([]);
  });
});

describe('a route of a test file (AC5)', () => {
  it('gives no endpoint and no limitation', async () => {
    const body =
      "const a = express();\nconst r = express.Router();\na.get('/x', h);\nr.get('/y', h);\na.get(config.p, h);";

    expect(await found(body, { tests: ['app.js'] })).toMatchObject({
      endpoints: [],
      unresolved: [],
      limitations: [],
    });
  });

  it('gives none to a function of the project that a test passes its application to', async () => {
    const { keys, index } = await indexed(
      [
        file('routes.js', `${express}module.exports = (a) => { a.get('/x', h); };`),
        file('a.test.js', `${express}const a = express();\nrequire('./routes')(a);`),
      ],
      { tests: ['a.test.js'] },
    );

    expect(keys('endpoint')).toEqual([]);
    expect(index.diagnostics).toEqual([]);
    expect(index.unresolvedReferences).toEqual([]);
  });
});

describe('what is not known to be an application or a router', () => {
  it.each([
    ['a parameter that nothing is passed to', "function add(a) { a.get('/x', h); }"],
    [
      'a parameter that gets something else',
      "function add(a) { a.get('/x', h); }\nadd(new Map());",
    ],
    [
      'a parameter that is set again',
      "function add(a) { a = other; a.get('/x', h); }\nadd(express());",
    ],
    [
      'a field that is set twice',
      "class S { constructor() { this.a = express(); this.a = other; } go() { this.a.get('/x', h); } }",
    ],
    ['what an unknown function gives', "make().get('/x', h);"],
    ['a chain on something else', "make().route('/x').get(h);"],
    ['a function that calls itself', "function f() { return f(); }\nf().get('/x', h);"],
  ])('gives nothing: %s', async (_, body) => {
    const { endpoints, unresolved, limitations } = await found(body);

    expect({ endpoints, limitations }).toEqual({ endpoints: [], limitations: [] });
    expect(unresolved.filter((each) => each.includes('computed-route-path'))).toEqual([]);
  });
});

it('a syntax error inside a route call leaves that call out, and the others stay', async () => {
  const { endpoints } = await found(
    "const a = express();\na.get('/ok', h);\na.get('/bad', (req, res) => { res.end(; });\na.get('/last', h);",
  );

  expect(endpoints).toContain('GET /ok');
  expect(endpoints).not.toContain('GET /bad');
});
