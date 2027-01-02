import { describe, expect, it } from 'vitest';
import { compareFiles } from './helpers.ts';

// F11 T4: the comparison reads a file again with what the resolver added to it.

const manifest = { 'package.json': JSON.stringify({ dependencies: { mongoose: '8' } }) };
const role = (fields: string, collection: string) =>
  `const mongoose = require('mongoose');
module.exports = mongoose.model('Role', new mongoose.Schema({ ${fields} }), '${collection}');
`;

describe('a schema and a model without a binding', { timeout: 60_000 }, () => {
  it.each([
    ['the schema', role('name: String, age: Number', 'roles'), 'schema|Role.schema', 'schema'],
    ['the model', role('name: String', 'staff'), 'model|Role', 'data-access'],
  ])('change apart from each other and from their file: %s', async (_, head, key, detail) => {
    const { changes } = await compareFiles(
      { ...manifest, 'role.js': role('name: String', 'roles') },
      { ...manifest, 'role.js': head },
    );

    expect(changes.changedEntities.map((e) => [e.key, e.changeKind, e.detailKinds])).toEqual([
      [`.|role.js|${key}`, 'modified', [detail]],
    ]);
  });
});
