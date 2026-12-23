import { describe, expect, it } from 'vitest';
import {
  buildSignature,
  ChangeScopeError,
  DependencySchema,
  EntitySchema,
  entityId,
  entityKey,
  LimitationSchema,
  numberDuplicates,
  packageOf,
  RangeSchema,
  RepositoryIndexSchema,
  rangeOf,
  SourceFileSchema,
  shorten,
  UnresolvedReferenceSchema,
} from '../src/index.ts';

const sha = 'a'.repeat(40);
const hash = 'b'.repeat(64);
const range = { startLine: 1, startColumn: 1, endLine: 2, endColumn: 4 };

const entity = {
  id: `${sha}:client|client/src/api.ts|function|placeOrder`,
  key: 'client|client/src/api.ts|function|placeOrder',
  kind: 'function',
  name: 'placeOrder',
  qualifiedName: 'placeOrder',
  layer: 'client',
  package: 'client',
  path: 'client/src/api.ts',
  range,
  signature: { text: '(order: Order): Promise<void>', truncated: false },
  exported: true,
  complexity: 1,
  contentHash: hash,
};

const dependency = {
  sourceId: entity.id,
  targetId: `${sha}:server|server/routes/order.ts|endpoint|POST /api/orders`,
  type: 'REQUESTS',
  status: 'inferred',
  rule: 'http-literal',
  evidence: [range],
};

const unresolved = {
  sourceId: entity.id,
  expression: { text: 'client.send(path)', truncated: false },
  reason: 'AMBIGUOUS_TARGET',
  range,
  candidateTargetIds: [dependency.targetId],
};

const file = {
  path: 'client/src/api.ts',
  package: 'client',
  fileType: 'ts',
  role: 'client',
  roleEvidence: ['imports react'],
  contentHash: hash,
};

const index = {
  commitSha: sha,
  engineVersion: '0.0.0',
  files: [file],
  entities: [entity],
  dependencies: [dependency],
  unresolvedReferences: [unresolved],
  externalCallCount: 0,
  diagnostics: [{ code: 'NOT_IMPLEMENTED', message: 'Nothing is indexed yet.' }],
};

describe('AC3 index types: valid and invalid samples', () => {
  it.each([
    ['SourceFile', SourceFileSchema, file],
    ['Entity', EntitySchema, entity],
    ['Dependency', DependencySchema, dependency],
    ['UnresolvedReference', UnresolvedReferenceSchema, unresolved],
    ['RepositoryIndex', RepositoryIndexSchema, index],
    ['Limitation', LimitationSchema, { code: 'X', message: 'm', path: 'a.ts', range }],
  ] as const)(
    '%s accepts a valid sample, rejects an unknown field and a missing one',
    (_n, schema, sample) => {
      expect(schema.safeParse(sample).success).toBe(true);
      expect(schema.safeParse({ ...sample, extra: 1 }).success).toBe(false);
      const [firstKey] = Object.keys(sample);
      const { [firstKey as keyof typeof sample]: _removed, ...rest } = sample;
      expect(schema.safeParse(rest).success).toBe(false);
    },
  );

  it('rejects unknown fields in nested objects', () => {
    expect(
      RepositoryIndexSchema.safeParse({ ...index, entities: [{ ...entity, body: 'x' }] }).success,
    ).toBe(false);
    expect(
      EntitySchema.safeParse({ ...entity, signature: { ...entity.signature, extra: 1 } }).success,
    ).toBe(false);
  });

  it('closes the value sets of the class diagram', () => {
    expect(EntitySchema.safeParse({ ...entity, kind: 'widget' }).success).toBe(false);
    expect(EntitySchema.safeParse({ ...entity, layer: 'middle' }).success).toBe(false);
    expect(DependencySchema.safeParse({ ...dependency, type: 'LIKES' }).success).toBe(false);
  });

  it('gives each kind-specific entity its closed details', () => {
    const endpoint = {
      ...entity,
      kind: 'endpoint',
      qualifiedName: 'POST /api/orders',
      details: { type: 'endpoint', httpMethod: 'POST', pathTemplate: '/api/orders' },
    };
    expect(EntitySchema.safeParse(endpoint).success).toBe(true);
    expect(
      EntitySchema.safeParse({ ...endpoint, details: { ...endpoint.details, extra: 1 } }).success,
    ).toBe(false);
    expect(EntitySchema.safeParse({ ...endpoint, details: undefined }).success).toBe(false);
    expect(
      EntitySchema.safeParse({
        ...endpoint,
        details: { type: 'style', selector: '.banner' },
      }).success,
    ).toBe(false);
    expect(
      EntitySchema.safeParse({
        ...entity,
        kind: 'model',
        details: { type: 'data-access', modelOrCollection: 'Order' },
      }).success,
    ).toBe(true);
    expect(
      EntitySchema.safeParse({
        ...entity,
        kind: 'selector',
        details: { type: 'style', selector: '.banner' },
      }).success,
    ).toBe(true);
    expect(
      EntitySchema.safeParse({
        ...entity,
        details: { type: 'style', selector: '.banner' },
      }).success,
    ).toBe(false);
  });
});

describe('AC4 a dependency is resolved or inferred', () => {
  it.each(['resolved', 'inferred'])('accepts %s', (status) => {
    expect(DependencySchema.safeParse({ ...dependency, status }).success).toBe(true);
  });

  it('rejects unresolved', () => {
    expect(DependencySchema.safeParse({ ...dependency, status: 'unresolved' }).success).toBe(false);
  });
});

describe('AC7 identity', () => {
  const parts = { package: 'client', path: 'src/api.ts', kind: 'function', qualifiedName: 'f' };

  it('gives equal keys and different IDs across revisions', () => {
    const key = entityKey(parts);
    expect(entityKey({ ...parts })).toBe(key);
    expect(entityId('1'.repeat(40), key)).not.toBe(entityId('2'.repeat(40), key));
    expect(entityId(sha, key)).toBe(`${sha}:${key}`);
  });

  it('builds the documented key shape', () => {
    expect(
      entityKey({
        package: 'server',
        path: 'server/routes/order.ts',
        kind: 'endpoint',
        qualifiedName: 'POST /api/orders',
      }),
    ).toBe('server|server/routes/order.ts|endpoint|POST /api/orders');
  });

  it('numbers duplicates in source order, the first without a number', () => {
    const key = entityKey(parts);
    expect(numberDuplicates([key, key, key])).toEqual([key, `${key}#2`, `${key}#3`]);
    expect(numberDuplicates([key, 'other', key])).toEqual([key, 'other', `${key}#2`]);
  });

  it('percent-encodes |, # and % inside a part', () => {
    expect(entityKey({ ...parts, qualifiedName: '#total' })).toBe(
      'client|src/api.ts|function|%23total',
    );
    expect(entityKey({ ...parts, qualifiedName: 'a|b' })).toBe('client|src/api.ts|function|a%7Cb');
    expect(entityKey({ ...parts, qualifiedName: '100%' })).toBe(
      'client|src/api.ts|function|100%25',
    );
    // A name that looks like a duplicate number stays different from the second duplicate.
    const second = numberDuplicates([entityKey(parts), entityKey(parts)])[1];
    expect(entityKey({ ...parts, qualifiedName: 'f#2' })).not.toBe(second);
  });

  it('finds the nearest package folder, or "." for the root and for no package', () => {
    const folders = ['.', 'client', 'client/packages/ui'];
    expect(packageOf('client/src/api.ts', folders)).toBe('client');
    expect(packageOf('client/packages/ui/Button.tsx', folders)).toBe('client/packages/ui');
    expect(packageOf('client/packages/uix/a.ts', folders)).toBe('client');
    expect(packageOf('server/app.ts', folders)).toBe('.');
    expect(packageOf('server/app.ts', [])).toBe('.');
    expect(packageOf('client/package.json', ['client'])).toBe('client');
  });
});

describe('AC11 copied source text is at most 200 code units', () => {
  const at = (n: number) => 'x'.repeat(n);

  it('accepts 200 and rejects 201 in the signature and the expression', () => {
    const fragment = (n: number) => ({ text: at(n), truncated: false });
    expect(EntitySchema.safeParse({ ...entity, signature: fragment(200) }).success).toBe(true);
    expect(EntitySchema.safeParse({ ...entity, signature: fragment(201) }).success).toBe(false);
    expect(
      UnresolvedReferenceSchema.safeParse({ ...unresolved, expression: fragment(200) }).success,
    ).toBe(true);
    expect(
      UnresolvedReferenceSchema.safeParse({ ...unresolved, expression: fragment(201) }).success,
    ).toBe(false);
  });

  it('shortens to 200 and marks it', () => {
    expect(shorten(at(200))).toEqual({ text: at(200), truncated: false });
    expect(shorten(at(201))).toEqual({ text: at(200), truncated: true });
  });

  it('cuts at 199 when 200 would split a surrogate pair', () => {
    const result = shorten(`${at(199)}😀${at(5)}`);
    expect(result.text).toBe(at(199));
    expect(result.truncated).toBe(true);
    const whole = shorten(`${at(198)}😀${at(5)}`);
    expect(whole.text).toBe(`${at(198)}😀`);
  });
});

describe('AC17 a signature marks a default without its value', () => {
  it('writes = … and drops the default expression', () => {
    const { text } = buildSignature({
      parameters: [{ name: 'key', type: 'string', defaultExpression: "'abc123'" }],
      returnType: 'void',
    });
    expect(text).toBe('(key: string = …): void');
    expect(text).not.toContain('abc123');
  });

  it('handles plain, untyped and default-only parameters and a missing return type', () => {
    expect(
      buildSignature({
        parameters: [
          { name: 'a', type: 'number' },
          { name: 'b' },
          { name: 'c', defaultExpression: '1' },
        ],
      }).text,
    ).toBe('(a: number, b, c = …)');
  });

  it('shortens a long signature', () => {
    const result = buildSignature({ parameters: [{ name: 'p'.repeat(300) }] });
    expect(result.text).toHaveLength(200);
    expect(result.truncated).toBe(true);
  });
});

describe('AC14 positions', () => {
  it('starts at line 1, column 1 and ends after the last character', () => {
    expect(rangeOf('abc\ndef', 0, 3)).toEqual({
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 4,
    });
    expect(rangeOf('abc\ndef', 4, 7)).toEqual({
      startLine: 2,
      startColumn: 1,
      endLine: 2,
      endColumn: 4,
    });
  });

  it('counts UTF-16 code units, so a character outside the BMP is two', () => {
    // "😀x": x starts at column 3 and ends at column 4.
    expect(rangeOf('😀x', 2, 3)).toEqual({
      startLine: 1,
      startColumn: 3,
      endLine: 1,
      endColumn: 4,
    });
  });

  it('does not count a byte order mark', () => {
    expect(rangeOf('\uFEFFab', 1, 3)).toEqual({
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 3,
    });
    expect(rangeOf('\uFEFFab\ncd', 4, 6)).toEqual({
      startLine: 2,
      startColumn: 1,
      endLine: 2,
      endColumn: 3,
    });
  });

  it('treats CRLF as one line break and keeps the CR out of the column', () => {
    expect(rangeOf('ab\r\ncd', 4, 6)).toEqual({
      startLine: 2,
      startColumn: 1,
      endLine: 2,
      endColumn: 3,
    });
    expect(rangeOf('ab\r\ncd', 0, 2)).toEqual({
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 3,
    });
  });

  it('rejects a line or column of 0', () => {
    expect(RangeSchema.safeParse(range).success).toBe(true);
    for (const key of ['startLine', 'startColumn', 'endLine', 'endColumn']) {
      expect(RangeSchema.safeParse({ ...range, [key]: 0 }).success).toBe(false);
    }
    expect(RangeSchema.safeParse({ ...range, startLine: 1.5 }).success).toBe(false);
  });
});

describe('error type', () => {
  it('carries a stable code and a message', () => {
    const error = new ChangeScopeError('INVALID_REVISION', 'No such revision.');
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('INVALID_REVISION');
    expect(error.message).toBe('No such revision.');
  });
});
