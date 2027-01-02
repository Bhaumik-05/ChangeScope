import { describe, expect, it } from 'vitest';
import { lines } from '../../change/helpers.ts';
import { covered, file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T12: every other form of an application, a router, a mount and a path. AC4.

const express = "const express = require('express');\nconst h = (req, res) => res.end();\n";

/** The endpoints as `path name @ line:text`, with the lines of `express` above not counted. */
async function endpointsOf(body: string, ...others: ReturnType<typeof file>[]) {
  const files = [file('app.js', express + body), ...others];
  const { ofKind, index } = await indexed(files);
  const found = ofKind('endpoint').map(({ path, key, range }) => {
    const text = files.find((f) => f.path === path)?.text ?? '';
    const [line, ...code] = covered(text, range).split(':');
    return `${path} ${key.split('|').at(-1)} @ ${Number(line) - 2}:${code.join(':')}`;
  });
  expect(index.unresolvedReferences).toEqual([]);
  expect(index.diagnostics).toEqual([]);
  return found.sort();
}
/** The same without the places. */
const names = async (...given: Parameters<typeof endpointsOf>) =>
  (await endpointsOf(...given)).map((each) => each.split(' @ ')[0]);

describe('mounts (AC4)', () => {
  it('are followed through routers in routers', async () => {
    const body = lines(
      'const a = express();',
      'const api = express.Router();',
      'const items = express.Router();',
      "items.get('/:id', h);",
      "api.use('/items/', items);",
      "a.use('/api', h, api);",
    );

    expect(await endpointsOf(body)).toEqual(["app.js GET /api/items/:id @ 4:items.get('/:id', h)"]);
  });

  it('give an endpoint for each different path, and one for the same path', async () => {
    const body = lines(
      'const a = express();',
      'const b = express();',
      'const r = express.Router();',
      "r.get('/x', h);",
      "a.use('/one', r);",
      "a.use(['/two', '/three'], r);",
      "b.use('/one/', r);",
    );

    expect(await names(body)).toEqual([
      'app.js GET /one/x',
      'app.js GET /three/x',
      'app.js GET /two/x',
    ]);
  });

  it('can be of an application, which is then a router', async () => {
    const body = lines(
      'const a = express();',
      'const admin = express();',
      "admin.get('/users', h);",
      "a.use('/admin', admin);",
    );

    expect(await names(body)).toEqual(['app.js GET /admin/users']);
  });

  it('end when routers are mounted in themselves or in each other', async () => {
    const body = lines(
      'const a = express();',
      'const r = express.Router();',
      'const s = express.Router();',
      "r.get('/x', h);",
      "a.use('/r', r);",
      "r.use('/self', r);",
      "r.use('/s', s);",
      "s.use('/r', r);",
    );

    expect(await names(body)).toEqual(['app.js GET /r/x']);
  });

  it.each([
    ['a library call', 'a.use(express.json(), r);'],
    ['a library function', "const joi = require('joi');\na.use(joi, r);"],
    ['what a library call gave', 'const json = express.json();\na.use(json, r);'],
    ['a project function', 'a.use(h, r);'],
    ['a function written there', 'a.use((req, res, next) => next(), r);'],
    ['a list with the router in it', 'a.use([h, r]);'],
    ['a list in a constant', 'const all = [h, r];\na.use(all);'],
    ['lists inside a list', 'const all = [h];\na.use([...all, [r]]);'],
  ])('have no path when the first argument is %s', async (_, use) => {
    const body = `const a = express();\nconst r = express.Router();\nr.get('/x', h);\n${use}`;

    expect(await names(body)).toEqual(['app.js GET /x']);
  });
});

describe('route calls (AC4)', () => {
  it('in a route() chain start at the name of their method', async () => {
    const body = lines(
      'const a = express();',
      "a.route('/orders')",
      '  .get(h)',
      '  .post(h, h);',
      "a.route('/one').put(h);",
    );

    expect(await endpointsOf(body)).toEqual([
      'app.js GET /orders @ 3:get(h)',
      'app.js POST /orders @ 4:post(h, h)',
      'app.js PUT /one @ 5:put(h)',
    ]);
  });

  it('of all() in a route() chain are middleware when a method follows', async () => {
    const body = lines(
      'const a = express();',
      "a.route('/x').all(h).get(h).all(h);",
      "a.all('/y', h).get('/z', h);",
    );

    expect(await endpointsOf(body)).toEqual([
      'app.js ALL /x @ 2:all(h)',
      "app.js ALL /y @ 3:all('/y', h)",
      'app.js GET /x @ 2:get(h)',
      "app.js GET /z @ 3:get('/z', h)",
    ]);
  });

  it('in a chain of calls each start at the name of their method, and a call on a new router does not', async () => {
    const body = lines(
      'const a = express().use(h);',
      "a.get('/a', h)",
      "  .use('/r', express.Router().get('/b', h))",
      "  .post('/c', h);",
      "a.get('/d', h).listen(3000);",
    );

    expect(await endpointsOf(body)).toEqual([
      "app.js GET /a @ 2:get('/a', h)",
      "app.js GET /d @ 5:a.get('/d', h)",
      "app.js GET /r/b @ 3:express.Router().get('/b', h)",
      "app.js POST /c @ 4:post('/c', h)",
    ]);
  });

  it('with a list of paths give one endpoint for each', async () => {
    const body = lines(
      'const a = express();',
      "const P = '/p';",
      "const both = [P, '/q'];",
      "a.get(['/m', '/n/', '/m'], h);",
      'a.post(both, h);',
    );

    expect(await names(body)).toEqual([
      'app.js GET /m',
      'app.js GET /n',
      'app.js POST /p',
      'app.js POST /q',
    ]);
  });

  it('keep the file as it is when a call in a chain is edited', async () => {
    const hashesOf = async (args: string) => {
      const { ofKind } = await indexed([
        file('app.js', `${express}express().route('/x').get(h).post(${args});`),
      ]);
      const hash = (e: { name: string; contentHash: string }) => [e.name, e.contentHash] as const;
      return new Map(ofKind('file', 'endpoint').map(hash));
    };
    const [before, after] = [await hashesOf('h'), await hashesOf('h, h')];

    expect(after.get('app.js')).toBe(before.get('app.js'));
    expect(after.get('GET /x')).toBe(before.get('GET /x'));
    expect(after.get('POST /x')).not.toBe(before.get('POST /x'));
  });

  it('in a chain are kept once in a file that also makes a model', async () => {
    const body = lines(
      "const { model, Schema } = require('mongoose');",
      "express().route('/x').get(h).post(h);",
      "module.exports = model('Order', new Schema({}));",
    );

    expect(await names(body)).toEqual(['app.js GET /x', 'app.js POST /x']);
  });

  it('link each call of a chain to its own handler', async () => {
    const { links } = await indexed([
      file(
        'app.js',
        lines(
          "const app = require('express')();",
          'function list() {}',
          'function create() {}',
          "app.route('/x').get(list).post(create);",
        ),
      ),
    ]);

    expect(links.filter((link) => link.includes('HANDLED_BY'))).toEqual([
      'app.js|endpoint|GET /x HANDLED_BY app.js|function|list handler resolved @ 4:list',
      'app.js|endpoint|POST /x HANDLED_BY app.js|function|create handler resolved @ 4:create',
    ]);
  });
});

describe('a router or an application (AC4)', () => {
  it.each([
    [
      'a field that the constructor sets',
      'class S { constructor() { this.app = express(); } go() { this.app.get("/x", h); } }',
    ],
    ['a field that is declared', 'class S { app = express(); go() { this.app.get("/x", h); } }'],
    [
      'a field of an object of the class',
      'class S { constructor() { this.app = express(); } }\nconst s = new S();\ns.app.get("/x", h);',
    ],
    [
      'a function that returns one',
      'function make() { const a = express(); return a; }\nmake().get("/x", h);',
    ],
    ['an arrow function', 'const make = () => express();\nconst a = make();\na.get("/x", h);'],
    ['a parameter', 'function add(a) { a.get("/x", h); }\nadd(express());'],
    [
      'a parameter that is passed on',
      'function add(a) { a.get("/x", h); }\nconst pass = (b) => add(b);\npass(express());',
    ],
    [
      'a method of an object',
      'const o = { add(name, a) { a.get("/x", h); } };\no.add("n", express());',
    ],
    [
      'a parameter of a constructor',
      'class S { constructor(a) { this.a = a; } go() { this.a.get("/x", h); } }\nnew S(express());',
    ],
  ])('is found in %s', async (_, body) => {
    expect(await names(body)).toEqual(['app.js GET /x']);
  });

  it.each([
    ['module.exports = (a) => {\n', '};'],
    ['module.exports = function (a) {\n', '};'],
    ['exports.default = function add(a) {\n', '};', '.default'],
  ])('is found when it is passed to another file: %s', async (start, end, read = '') => {
    const routes = `${express}${start}a.get('/x', h);\n${end}`;

    expect(
      await names(`const a = express();\nrequire('./r')${read}(a);`, file('r.js', routes)),
    ).toEqual(['r.js GET /x']);
  });

  it('is found as the field of an object that another file exports', async () => {
    const server = `${express}class S { constructor() { this.app = express(); } }\nmodule.exports = new S().app;`;

    expect(await names("require('./server').get('/x', h);", file('server.js', server))).toEqual([
      'app.js GET /x',
    ]);
  });

  it('counts each call that passes another one', async () => {
    const body = lines(
      'const a = express();',
      'const r = express.Router();',
      "a.use('/r', r);",
      "function add(to) { to.get('/x', h); }",
      'add(a);',
      'add(r);',
    );

    expect(await names(body)).toEqual(['app.js GET /r/x', 'app.js GET /x']);
  });

  it('made by one function for two mounts has both paths', async () => {
    const body = lines(
      'const a = express();',
      "function crud() { const r = express.Router(); r.get('/', h); return r; }",
      "a.use('/users', crud());",
      "a.use('/orders', crud());",
    );

    expect(await names(body)).toEqual(['app.js GET /orders', 'app.js GET /users']);
  });
});
