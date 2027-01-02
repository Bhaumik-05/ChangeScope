import type { Entity } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { lines } from '../../change/helpers.ts';
import { commitSha, covered, file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T11: applications, routers, one level of mounts and a named handler. AC4 (simple cases).

const handlers = file(
  'handlers.js',
  'exports.list = (req, res) => res.json([]);\nexports.create = (req, res) => res.json({});\n',
);
/** The endpoints of `app.js` and of the other files, as `path|endpoint|name`. */
async function endpointsOf(body: string, ...others: ReturnType<typeof file>[]) {
  const { keys } = await indexed([file('app.js', body), handlers, ...others]);
  return keys('endpoint').sort();
}
const app = "const express = require('express');\nconst h = (req, res) => res.end();\n";

describe('an endpoint (AC4)', () => {
  const routes = lines(
    "import { Router } from 'express';",
    "import { create } from './handlers';",
    'export const router = Router();',
    "router.post('/:id', create);",
  );
  const files = [
    handlers,
    file('routes.ts', routes),
    file(
      'app.ts',
      lines(
        "import express from 'express';",
        "import { router } from './routes';",
        'const app = express();',
        "app.use('/api/orders', router);",
      ),
    ),
  ];

  it('belongs to the file of the route call, with the path of the mount in front', async () => {
    const { ofKind, index } = await indexed(files);
    const key = '.|routes.ts|endpoint|POST /api/orders/:id';
    const [endpoint, ...more] = ofKind('endpoint');

    expect(more).toEqual([]);
    expect(endpoint).toEqual({
      id: `${commitSha}:${key}`,
      key,
      kind: 'endpoint',
      name: 'POST /api/orders/:id',
      qualifiedName: 'POST /api/orders/:id',
      layer: 'unclassified',
      package: '.',
      path: 'routes.ts',
      range: { startLine: 4, startColumn: 1, endLine: 4, endColumn: 28 },
      exported: false,
      contentHash: expect.any(String),
      details: { type: 'endpoint', httpMethod: 'POST', pathTemplate: '/api/orders/:id' },
    } satisfies Entity);
    expect(covered(routes, (endpoint as Entity).range)).toBe("4:router.post('/:id', create)");
    expect(index.unresolvedReferences).toEqual([]);
    expect(index.diagnostics).toEqual([]);
  });

  it('is linked to its handler in place of the file, which keeps the router', async () => {
    const { links } = await indexed(files);

    expect(links.filter((link) => link.startsWith('routes.ts'))).toEqual([
      'routes.ts|endpoint|POST /api/orders/:id HANDLED_BY handlers.js|function|create handler resolved @ 4:create',
      'routes.ts|file|routes.ts REFERENCES routes.ts|variable|router reference resolved @ 4:router',
    ]);
  });

  it('leaves another use of the handler in the file with that evidence only', async () => {
    const { links } = await indexed([
      handlers,
      file(
        'app.js',
        lines(
          "const { list } = require('./handlers');",
          "const app = require('express')();",
          "app.get('/a', list);",
          'console.log(list);',
        ),
      ),
    ]);

    expect(links.filter((link) => link.includes('handlers.js'))).toEqual([
      'app.js|endpoint|GET /a HANDLED_BY handlers.js|function|list handler resolved @ 3:list',
      'app.js|file|app.js REFERENCES handlers.js|function|list reference resolved @ 4:list',
    ]);
  });

  it('has its own tokens: an edited route call does not change the file', async () => {
    const hashesOf = async (path: string) => {
      const { ofKind } = await indexed([
        handlers,
        file('app.js', `${app}const app = express();\napp.get('/a', ${path});`),
      ]);
      return ofKind('file', 'endpoint')
        .filter((e) => e.path === 'app.js')
        .map((e) => [e.kind, e.contentHash]);
    };
    const before = new Map((await hashesOf('h')) as [string, string][]);
    const after = new Map((await hashesOf('h, h')) as [string, string][]);

    expect(after.get('file')).toBe(before.get('file'));
    expect(after.get('endpoint')).not.toBe(before.get('endpoint'));
  });
});

describe('the methods of a route call (AC4)', () => {
  it.each(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'all'])(
    'include %s',
    async (method) => {
      expect(await endpointsOf(`${app}const app = express();\napp.${method}('/x', h);`)).toEqual([
        `app.js|endpoint|${method.toUpperCase()} /x`,
      ]);
    },
  );
});

describe('an application and a router (AC4)', () => {
  it.each([
    ['express.Router()', "const express = require('express');\nconst r = express.Router();"],
    ['new Router()', "const { Router } = require('express');\nconst r = new Router();"],
    ['a default import', "import express from 'express';\nconst r = express.Router();"],
    ['another name', "import { Router as R } from 'express';\nconst r = R({ strict: true });"],
  ])('are found as %s', async (_, made) => {
    const text = `${made}\nconst h = () => {};\nr.get('/x', h);\nrequire('express')().use('/api', r);`;

    expect(await endpointsOf(text)).toEqual(['app.js|endpoint|GET /api/x']);
  });

  it.each([
    ['module.exports', 'module.exports = r;', "require('./r')"],
    ['a name', 'exports.r = r;', "require('./r').r"],
    ['an object', 'module.exports = { r };', "require('./r').r"],
  ])('are followed through %s of another file', async (_, exported, taken) => {
    const router = `${app}const r = express.Router();\nr.get('/x', h);\n${exported}`;

    expect(
      await endpointsOf(`${app}express().use('/api', ${taken});`, file('r.js', router)),
    ).toEqual(['r.js|endpoint|GET /api/x']);
  });

  it('give the same endpoint for each of two mounts, and both are kept beside a model', async () => {
    const { keys, links } = await indexed([
      handlers,
      file(
        'app.js',
        lines(
          "const { list } = require('./handlers');",
          "const { model, Schema } = require('mongoose');",
          "const { Router } = require('express');",
          "const app = require('express')();",
          'const r = Router();',
          "r.get('/x', list);",
          "app.use('/a', r);",
          "app.use('/b', r);",
          "app.use('/b/', r);",
          "module.exports = model('Order', new Schema({}));",
        ),
      ),
    ]);

    expect(keys('endpoint', 'model', 'schema').sort()).toEqual([
      'app.js|endpoint|GET /a/x',
      'app.js|endpoint|GET /b/x',
      'app.js|model|Order',
      'app.js|schema|Order.schema',
    ]);
    expect(links.filter((link) => link.includes('HANDLED_BY'))).toEqual([
      'app.js|endpoint|GET /a/x HANDLED_BY handlers.js|function|list handler resolved @ 6:list',
      'app.js|endpoint|GET /b/x HANDLED_BY handlers.js|function|list handler resolved @ 6:list',
    ]);
  });
});

describe('the full path (AC4)', () => {
  it.each([
    ['/api/orders/', '/', '/api/orders'],
    ['/api//', '//x/', '/api/x'],
    ['/', '/', '/'],
    ['/Api', '/:orderId', '/Api/:orderId'],
  ])('of %s and %s is %s', async (mount, route, path) => {
    const text = `${app}const r = express.Router();\nr.get('${route}', h);\nexpress().use('${mount}', r);`;

    expect(await endpointsOf(text)).toEqual([`app.js|endpoint|GET ${path}`]);
  });

  it('is that of the route call on an application, and of a mount without a path', async () => {
    const text = `${app}const app = express();\nconst r = express.Router();\napp.get('/a', h);\nr.get('/b', h);\napp.use(r);`;

    expect(await endpointsOf(text)).toEqual(['app.js|endpoint|GET /a', 'app.js|endpoint|GET /b']);
  });

  it('can come from a constant of another file', async () => {
    const text = `${app}const { BASE } = require('./paths');\nexpress().get(BASE + '/x', h);`;

    expect(await endpointsOf(text, file('paths.js', "exports.BASE = '/api';"))).toEqual([
      'app.js|endpoint|GET /api/x',
    ]);
  });

  it('given twice in one file is two endpoints', async () => {
    const text = `${app}const app = express();\napp.get('/a', h);\napp.get('/a', h);`;

    expect(await endpointsOf(text)).toEqual(['app.js|endpoint|GET /a', 'app.js|endpoint|GET /a#2']);
  });
});

describe('what is no endpoint', () => {
  it.each([
    ['a setting that is read', "const app = express();\napp.get('env');"],
    ['a map', "const map = new Map();\nmap.get('/x', h);"],
    ['a client', "const axios = require('axios');\naxios.post('/x', h);"],
    ['a class of the project', "class Router { get() {} }\nnew Router().get('/x', h);"],
    ['a variable that is assigned again', "let app = express();\napp = other;\napp.get('/x', h);"],
    ['a parameter', "function add(app) { app.get('/x', h); }"],
    ['a router that is not mounted', "const r = express.Router();\nr.get('/x', h);"],
    ['a path that cannot be read', 'express().get(config.path, h);'],
    [
      'a mount with a path that cannot be read',
      "const r = express.Router();\nr.get('/x', h);\nexpress().use(config.prefix, r);",
    ],
  ])('is %s', async (_, body) => {
    expect(await endpointsOf(app + body)).toEqual([]);
  });

  it('is a route in a test file, and a router that only a test mounts', async () => {
    const router = `${app}const r = express.Router();\nr.get('/x', h);\nmodule.exports = r;`;
    const test = `${app}const app = express();\napp.get('/t', h);\napp.use('/t', require('./r'));`;
    const { keys } = await indexed([file('r.js', router), file('r.test.js', test)], {
      tests: ['r.test.js'],
    });

    expect(keys('endpoint')).toEqual([]);
  });
});
