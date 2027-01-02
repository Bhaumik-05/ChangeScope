import { describe, expect, it } from 'vitest';
import type { ParseFile } from '../../../src/index.ts';
import { file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T8: the native driver and its collections. AC24.

const uses = (...names: string[]) =>
  JSON.stringify({ dependencies: Object.fromEntries(names.map((name) => [name, '1'])) });
const configs = { 'package.json': uses('mongodb', 'mongodb-legacy', 'mongoose', 'firebase-admin') };
const client = `const { MongoClient } = require('mongodb');\n`;
const mongoose = `const mongoose = require('mongoose');\n`;

/** The collections, the links to them and what is unresolved. */
async function found(files: ParseFile[], options: Parameters<typeof indexed>[1] = { configs }) {
  const { keys, links, unresolved, ofKind, index } = await indexed(files, options);
  return {
    collections: keys('collection'),
    links: links.filter((l) => l.includes('|collection|')),
    unresolved,
    ofKind,
    index,
  };
}
const link = (type: string, status: string, at: string, source = 'u.js|function|go') =>
  `${source} ${type} .|collection|orders driver-operation ${status} @ ${at}`;

describe('a collection of the native driver (AC24)', () => {
  it.each([
    ['new MongoClient', client, 'new MongoClient(x).db()'],
    ['MongoClient.connect', client, '(await MongoClient.connect(x)).db(x)'],
    ['the whole package', `const m = require('mongodb');\n`, 'new m.MongoClient(x).db()'],
    ['client.connect', client, '(await new MongoClient(x).connect()).db()'],
    ['mongoose.connection', mongoose, 'mongoose.connection'],
    ['the database of mongoose.connection', mongoose, 'mongoose.connection.db'],
    ['another database of it', mongoose, "mongoose.connection.useDb('x')"],
    ['the client of it', mongoose, 'mongoose.connection.getClient().db()'],
  ])('is resolved through %s', async (_, head, on) => {
    const call = `${on}.collection('orders').insertOne({})`;
    const { collections, links, unresolved } = await found([
      file('u.js', `${head}async function go(x) { return ${call}; }`),
    ]);

    expect(collections).toEqual(['.|collection|orders']);
    expect(links).toEqual([link('WRITES', 'resolved', `2:${call}`)]);
    expect(unresolved).toEqual([]);
  });

  it('is resolved through bindings, from another file too', async () => {
    const { links } = await found([
      file(
        'db.js',
        `${client}const client = new MongoClient('');
const db = client.db('shop');
module.exports = { db };`,
      ),
      file(
        'u.js',
        `const { db } = require('./db');
const orders = db.collection('orders');
function go() { return orders.find({}).toArray(); }`,
      ),
    ]);

    expect(links).toEqual([link('READS', 'resolved', '3:orders.find({})')]);
  });

  it('is found through an object of collections', async () => {
    const { collections, links } = await found([
      file(
        'db.js',
        `${client}const internal = new MongoClient('').db();
exports.db = { orders: internal.collection('orders'), users: internal.collection('users') };`,
      ),
      file(
        'u.js',
        `const { db } = require('./db');
function go() { return db.orders.deleteMany({}); }`,
      ),
    ]);

    // It is used with the driver, also where no operation is called on it.
    expect(collections).toEqual(['.|collection|orders', '.|collection|users']);
    expect(links).toEqual([link('WRITES', 'resolved', '2:db.orders.deleteMany({})')]);
  });

  it.each([
    ['a parameter', 'function go(db) { return %; }', 'db'],
    [
      'another package around the driver',
      `const m = require('mongodb-legacy'); const c = new m.MongoClient(''); function go() { return %; }`,
      'c.db()',
    ],
    ['a member of one', 'function go(req) { return %; }', 'req.app.locals.db'],
    ['what a function gives', 'function go(x) { return %; }', 'x.getDb()'],
    [
      'a client that is set again',
      `${client.trim()} let c = new MongoClient(''); c = null; function go() { return %; }`,
      'c.db()',
    ],
    [
      'a connection of its own',
      `${mongoose.trim()} const c = mongoose.createConnection(''); function go() { return %; }`,
      'c',
    ],
  ])('is inferred on %s', async (_, body, on) => {
    const call = `${on}.collection('orders').countDocuments()`;
    const { collections, links, unresolved } = await found([file('u.js', body.replace('%', call))]);

    expect(collections).toEqual(['.|collection|orders']);
    expect(links).toEqual([link('READS', 'inferred', `1:${call}`)]);
    expect(unresolved).toEqual([]);
  });

  it('has a static name, and operations as models have', async () => {
    const { links } = await found([
      file(
        'u.js',
        `const NAME = 'orders';
function go(db) { return db.collection(NAME).aggregate([{ $out: 'x' }]); }
db.collection('orders').watch();`,
      ),
    ]);

    expect(links).toEqual([
      link('READS', 'inferred', "3:db.collection('orders').watch()", 'u.js|file|u.js'),
      link('WRITES', 'inferred', "2:db.collection(NAME).aggregate([{ $out: 'x' }])"),
    ]);
  });

  it('is one entity for each package, with the folder and layer of the package', async () => {
    const use = (path: string, folder: string) => ({
      ...file(path, `exports.go = (db) => db.collection('orders').find();`),
      package: folder,
    });
    const { ofKind } = await found([use('a/1.js', 'a'), use('a/2.js', 'a'), use('b/1.js', 'b')], {
      configs: { 'a/package.json': uses('mongodb'), 'b/package.json': uses('mongoose') },
      folders: ['a', 'b'],
    });
    const [first, second, ...others] = ofKind('collection');
    const [held] = ofKind('package');

    expect(others).toEqual([]);
    expect(second?.key).toBe('b|b|collection|orders');
    expect(first).toEqual({
      id: `${'a'.repeat(40)}:a|a|collection|orders`,
      key: 'a|a|collection|orders',
      kind: 'collection',
      name: 'orders',
      qualifiedName: 'orders',
      layer: 'unclassified',
      package: 'a',
      path: 'a',
      range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 },
      exported: false,
      contentHash: held?.contentHash,
      details: { type: 'data-access', modelOrCollection: 'orders' },
    });
  });

  it.each([
    ['a computed name', 'function go(db, name) { return db.collection(name).find(); }'],
    ['a name with a computed part', 'function go(db, x) { return db.collection("a" + x).find(); }'],
    ['no operation, of unknown origin', "function go(db) { return db.collection('orders'); }"],
    ['another member', "function go(db) { return db.collection('orders').doc('x').get(); }"],
    ['no name', `${mongoose}function go() { return mongoose.connection.collection().find(); }`],
    ['an empty name', "function go(db) { return db.collection('').find(); }"],
    ['a function of this name', "function go(collection) { return collection('orders').find(); }"],
    [
      'a method of the project',
      `class Store { collection(name) { return [name]; } }
const store = new Store();
function go() { return store.collection('orders').find((x) => x); }`,
    ],
    [
      'Firestore',
      `const admin = require('firebase-admin');
const db = admin.firestore();
function go() { return [db.collection('orders').where('a', '==', 1), admin.firestore().collection('orders').where('b')]; }`,
    ],
  ])('is not %s', async (_, body) => {
    const { collections, links } = await found([file('u.js', body)]);

    expect({ collections, links }).toEqual({ collections: [], links: [] });
  });

  describe('of Firestore, in a package that lists MongoDB too (AC32)', () => {
    const both = {
      configs: {
        'package.json': uses(
          'mongodb',
          'express',
          'mongodb-legacy',
          'firebase-admin',
          'firebase',
          '@google-cloud/firestore',
        ),
      },
    };
    const admin = `const admin = require('firebase-admin');\n`;

    it.each([
      ['what the package gives', admin, 'admin.firestore()'],
      ['a chain of calls', admin, 'admin.app().firestore()'],
      ['a longer chain', admin, 'admin.initializeApp({}).firestore().withConverter(x)'],
      ['a chain that a const cuts in two', `${admin}const app = admin.app();\n`, 'app.firestore()'],
      ['a const', `${admin}const db = admin.app().firestore();\n`, 'db'],
      ['a subpath', "import { getFirestore } from 'firebase-admin/firestore';\n", 'getFirestore()'],
      [
        'the client package',
        "import { getFirestore } from 'firebase/firestore';\n",
        'getFirestore(x)',
      ],
      ['a class', "import { Firestore } from '@google-cloud/firestore';\n", 'new Firestore()'],
      ['an import', "import { db } from './db';\n", 'db'],
    ])('is none, through %s', async (_, head, on) => {
      const { collections, links } = await found(
        [
          file('db.js', `${admin}exports.db = admin.app().firestore();`),
          file(
            'u.js',
            `${head}export function go(x) { return ${on}.collection('orders').where('a', '==', 1); }`,
          ),
        ],
        both,
      );

      expect({ collections, links }).toEqual({ collections: [], links: [] });
    });

    it.each([
      ['a parameter', '', 'x'],
      [
        'mongodb-legacy',
        "import { MongoClient } from 'mongodb-legacy';\n",
        'new MongoClient(x).db()',
      ],
      [
        'a chain of another package',
        "import express from 'express';\nconst app = express();\n",
        "app.get('db').use()",
      ],
      [
        'a chain of the driver',
        "import { MongoClient } from 'mongodb';\n",
        'new MongoClient(x).db().admin()',
      ],
    ])('is inferred on %s', async (_, head, on) => {
      const call = `${on}.collection('orders').find()`;
      const { links } = await found(
        [file('u.js', `${head}export function go(x) { return ${call}; }`)],
        both,
      );

      expect(links).toEqual([link('READS', 'inferred', `${head.split('\n').length}:${call}`)]);
    });
  });

  it('needs MongoDB in the nearest package.json that has dependency fields', async () => {
    const body = `exports.go = (db) => db.collection('orders').where('a', '==', 1);`;
    const read = async (own: string, root = uses('mongodb')) =>
      (
        await found([file('web/u.js', body)], {
          configs: { 'package.json': root, 'web/package.json': own },
        })
      ).collections;

    expect(await read(uses('firebase'))).toEqual([]);
    expect(await read('{ "dependencies": {} }')).toEqual([]);
    expect(await read('{ "type": "module" }')).toEqual(['.|collection|orders']);
    expect(await read('{ "type": "module" }', uses('express'))).toEqual([]);
  });

  it('leaves no unresolved reference to an operation, and counts it as external', async () => {
    const files = (body: string) => [
      file('own.js', 'class Own { find() {} collection() {} }\nmodule.exports = Own;'),
      file('u.js', body),
    ];
    const known = await found(files(`const go = (db) => db.collection('orders').find();`));
    const computed = await found(files('const go = (db, name) => db.collection(name).find();'));

    expect(computed.unresolved).toHaveLength(2);
    expect(known.unresolved).toEqual([]);
    expect(known.index.externalCallCount).toBe(computed.index.externalCallCount + 2);
  });
});
