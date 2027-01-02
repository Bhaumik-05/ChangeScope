import { describe, expect, it } from 'vitest';
import { lines } from '../../change/helpers.ts';
import { file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T13: the argument table and the source of the uses in a route call. AC6. What is inside a
// function that is written there gets an entity of its own in T15.

const shared = file(
  'shared.js',
  lines(
    'function read(req, res) {}',
    'function check(req, res, next) {}',
    'const catchErrors = (fn) => (req, res) => fn(req, res);',
    'const requireRole = (role) => (req, res, next) => next(role);',
    "const ROLES = { ADMIN: 'admin' };",
    'const controller = { list(req, res) {} };',
    "const upload = require('joi')({});",
    'module.exports = { read, check, catchErrors, requireRole, ROLES, controller, upload };',
  ),
);
const names = 'read, check, catchErrors, requireRole, ROLES, controller, upload';
const app = lines(
  `const { ${names} } = require('./shared');`,
  "const express = require('express');",
  'const app = express();',
);

/** What the code after the three lines of `app` gives. The links of `app` itself are left out. */
async function found(body: string, ...others: ReturnType<typeof file>[]) {
  const { links, unresolved, ...rest } = await indexed([
    shared,
    file('app.js', app + body),
    ...others,
  ]);
  const short = (each: string) =>
    each.replaceAll('app.js|endpoint|', '').replace(/shared\.js\|\w+\|/g, '');
  return {
    ...rest,
    links: links
      .filter((link) => link.startsWith('app.js') && !link.includes('app.js|variable|app '))
      .map(short),
    unresolved: unresolved.map(short),
  };
}

/** Each row with the links of its argument: type, target, rule and place, without the source. */
const rows: [string, string, [string, string][]][] = [
  ['a function', 'read', [['read', 'read']]],
  ['an assertion', '(read)', [['read', 'read']]],
  ['a method of an object', 'controller.list', [['controller.list', 'controller.list']]],
  ['a member of a module', "require('./shared').read", [['read', "require('./shared').read"]]],
  ['a variable', 'upload', [['upload', 'upload']]],
  ['a member that is no entity', 'upload.any', [['upload', 'upload']]],
  ['a call of one', "upload.single('photo')", [['upload', 'upload']]],
  ['bind', 'read.bind(null)', [['read', 'read']]],
  ['bind of a method', 'controller.list.bind(app)', [['controller.list', 'controller.list']]],
];

describe('an argument that leads to an entity (AC6)', () => {
  it.each(rows)('is the handler when it is the last one: %s', async (_, argument, targets) => {
    const { links, unresolved } = await found(`app.get('/x', ${argument});`);

    expect(links).toEqual(
      targets.map(([target, at]) => `GET /x HANDLED_BY ${target} handler resolved @ 4:${at}`),
    );
    expect(unresolved).toEqual([]);
  });

  it.each(rows)('is middleware when it is an earlier one: %s', async (_, argument, targets) => {
    const { links } = await found(`app.get('/x', ${argument}, express.json());`);

    expect(links).toEqual(
      targets.map(
        ([target, at]) => `GET /x USES_MIDDLEWARE ${target} middleware resolved @ 4:${at}`,
      ),
    );
  });

  it('is found as a method of the class around the call', async () => {
    const text = lines(
      "import { Router } from 'express';",
      'export class Api {',
      '  router = Router();',
      '  list(req: unknown, res: unknown) {}',
      '  check(req: unknown, res: unknown) {}',
      "  routes() { this.router.get('/x', this.check, this.list.bind(this)); }",
      '}',
    );
    const { links } = await indexed([
      file('api.ts', text),
      file(
        'main.ts',
        "import express from 'express';\nimport { Api } from './api';\nexpress().use(new Api().router);",
      ),
    ]);

    expect(links.filter((link) => link.includes('endpoint'))).toEqual([
      'api.ts|endpoint|GET /x HANDLED_BY api.ts|method|Api.list handler resolved @ 6:this.list',
      'api.ts|endpoint|GET /x USES_MIDDLEWARE api.ts|method|Api.check middleware resolved @ 6:this.check',
    ]);
    expect(links.filter((link) => link.startsWith('api.ts|method|Api.routes'))).toEqual([]);
  });
});

describe('a call as an argument (AC6)', () => {
  it.each([
    ['the last', 'catchErrors(read)', 'HANDLED_BY read handler'],
    ['an earlier', 'catchErrors(read), express.json()', 'USES_MIDDLEWARE read middleware'],
  ])('links the wrapper, and its function as %s argument', async (_, written, edge) => {
    const { links } = await found(`app.get('/x', ${written});`);

    expect(links).toEqual(
      [
        `GET /x ${edge} resolved @ 4:read`,
        'GET /x USES_MIDDLEWARE catchErrors wrapper resolved @ 4:catchErrors(read)',
      ].sort(),
    );
  });

  it('gives what is no function to the endpoint, as F04 has it', async () => {
    const { links } = await found("app.get('/x', requireRole(ROLES.ADMIN), read);");

    expect(links).toEqual([
      'GET /x HANDLED_BY read handler resolved @ 4:read',
      'GET /x REFERENCES ROLES reference resolved @ 4:ROLES',
      'GET /x USES_MIDDLEWARE requireRole wrapper resolved @ 4:requireRole(ROLES.ADMIN)',
    ]);
  });

  it('of a library links only the functions it is given', async () => {
    const { links, unresolved } = await found(
      "const joi = require('joi');\napp.get('/x', express.json(), joi(check), joi(read.bind(null)));",
    );

    expect(links).toEqual([
      'GET /x HANDLED_BY read handler resolved @ 5:read',
      'GET /x USES_MIDDLEWARE check middleware resolved @ 5:check',
    ]);
    expect(unresolved).toEqual([]);
  });

  it('inside another call keeps its own type', async () => {
    const { links } = await found("app.get('/x', catchErrors(requireRole('a')));");

    expect(links).toEqual([
      "GET /x CALLS requireRole call resolved @ 4:requireRole('a')",
      "GET /x USES_MIDDLEWARE catchErrors wrapper resolved @ 4:catchErrors(requireRole('a'))",
    ]);
  });
});

describe('which argument is the handler (AC6)', () => {
  it.each([
    ['lists', "app.get('/x', [check, [upload]], [read]);"],
    ['a list that is spread', "app.get('/x', ...[check, upload], read);"],
    ['a route() chain', "app.route('/x').get(check, upload, read);"],
    ['all() before it in a route() chain', "app.route('/x').all(check, upload).get(read);"],
  ])('is the last one, with %s', async (_, body) => {
    const { links } = await found(body);

    expect(links).toEqual([
      'GET /x HANDLED_BY read handler resolved @ 4:read',
      'GET /x USES_MIDDLEWARE check middleware resolved @ 4:check',
      'GET /x USES_MIDDLEWARE upload middleware resolved @ 4:upload',
    ]);
  });

  it('gives each method after all() its middleware', async () => {
    const { links } = await found("app.route('/x').all(check).get(read).put(read);");

    expect(links).toEqual([
      'GET /x HANDLED_BY read handler resolved @ 4:read',
      'GET /x USES_MIDDLEWARE check middleware resolved @ 4:check',
      'PUT /x HANDLED_BY read handler resolved @ 4:read',
      'PUT /x USES_MIDDLEWARE check middleware resolved @ 4:check',
    ]);
  });

  it('can be a list in a constant, which is an entity itself', async () => {
    const { links } = await found("const both = [check, upload];\napp.get('/x', both, read);");

    expect(links).toEqual([
      'GET /x HANDLED_BY read handler resolved @ 5:read',
      'GET /x USES_MIDDLEWARE app.js|variable|both middleware resolved @ 5:both',
      'app.js|variable|both REFERENCES check reference resolved @ 4:check',
      'app.js|variable|both REFERENCES upload reference resolved @ 4:upload',
    ]);
  });
});

describe('the source of a use in a route call (AC6)', () => {
  it('is each endpoint of the call', async () => {
    const { links } = await found("app.get(['/a', '/b'], requireRole(ROLES.ADMIN));");

    expect(links).toEqual(
      ['/a', '/b'].flatMap((path) => [
        `GET ${path} REFERENCES ROLES reference resolved @ 4:ROLES`,
        `GET ${path} USES_MIDDLEWARE requireRole wrapper resolved @ 4:requireRole(ROLES.ADMIN)`,
      ]),
    );
  });

  it('stays the file for another use, for the router and without an endpoint', async () => {
    const { links } = await indexed([
      shared,
      file(
        'app.js',
        `${app}app.get('/x', read);\nread();\napp.get(config.p, read);\nsetTimeout(read);`,
      ),
    ]);

    expect(links.filter((link) => link.startsWith('app.js'))).toEqual([
      'app.js|endpoint|GET /x HANDLED_BY shared.js|function|read handler resolved @ 4:read',
      'app.js|file|app.js CALLS shared.js|function|read call resolved @ 5:read()',
      'app.js|file|app.js REFERENCES app.js|variable|app reference resolved @ 4:app, 6:app',
      'app.js|file|app.js REFERENCES shared.js|function|read reference resolved @ 6:read, 7:read',
    ]);
  });

  it('is the endpoint for the constant of its path', async () => {
    const { links } = await found("const PATH = '/p';\napp.get(PATH, read);");

    expect(links).toEqual([
      'GET /p HANDLED_BY read handler resolved @ 5:read',
      'GET /p REFERENCES app.js|variable|PATH reference resolved @ 5:PATH',
    ]);
  });

  it('is the endpoint for a function around the call that is not inside it', async () => {
    const { links } = await found("function add() { app.get('/x', catchErrors(read)); read(); }");

    expect(links).toEqual([
      'GET /x HANDLED_BY read handler resolved @ 4:read',
      'GET /x USES_MIDDLEWARE catchErrors wrapper resolved @ 4:catchErrors(read)',
      'app.js|function|add CALLS read call resolved @ 4:read()',
    ]);
  });

  it('is the endpoint for an unresolved reference, which the file does not keep', async () => {
    const { links, unresolved, keys } = await found(
      "const other = require('./other');\napp.get('/x', other.nothing, other);",
      file('other.js', 'module.exports = load();'),
    );

    expect(keys('endpoint')).toEqual(['app.js|endpoint|GET /x']);
    expect(links).toEqual([]);
    expect(unresolved).toEqual(['no-entity GET /x @ 5:other', 'no-entity GET /x @ 5:other']);
  });

  it('stays the file for a module that is not found', async () => {
    const { unresolved } = await found("app.get('/x', require('./gone').a);");

    expect(unresolved).toEqual(["module-not-found app.js|file|app.js @ 4:require('./gone')"]);
  });
});

describe('a model in a route call (AC6)', () => {
  const order = file(
    'order.js',
    "const { model, Schema } = require('mongoose');\nmodule.exports = model('Order', new Schema({}));",
  );
  const orders = "const Order = require('./order');\nconst mongoose = require('mongoose');\n";
  const model = 'order.js|model|Order';

  it('is read by the endpoint in a callback, which is no entity', async () => {
    const { links, unresolved, keys, index } = await found(
      `${orders}const { body } = require('joi');\napp.post('/x', body('email').custom((email) => Order.findOne({ email })), read);`,
      order,
    );

    expect(links).toEqual([
      'POST /x HANDLED_BY read handler resolved @ 7:read',
      `POST /x READS ${model} model-operation resolved @ 7:Order.findOne({ email })`,
    ]);
    expect(unresolved).toEqual([]);
    expect(keys('function').filter((key) => key.startsWith('app.js'))).toEqual([]);
    expect(index.diagnostics).toEqual([]);
  });

  it('is looked up, and passed on, by each endpoint', async () => {
    const { links, unresolved } = await found(
      `${orders}app.get(['/a', '/b'], check(() => mongoose.model('Order').find()), check(Order), check(() => mongoose.model('No')));`,
      order,
    );
    const at = (path: string) => [
      `GET ${path} READS ${model} model-name inferred @ 6:mongoose.model('Order').find()`,
      `GET ${path} REFERENCES ${model} reference resolved @ 6:Order`,
    ];

    expect(links.filter((link) => link.includes(model))).toEqual([...at('/a'), ...at('/b')]);
    expect(unresolved).toEqual([
      "unknown-model GET /a @ 6:mongoose.model('No')",
      "unknown-model GET /b @ 6:mongoose.model('No')",
    ]);
  });
});
