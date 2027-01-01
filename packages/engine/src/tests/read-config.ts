// The keys of a Jest or Vitest configuration that choose test files (F09 spec, "Reading a
// configuration"; FR-23). The text is parsed as data and never run (NFR-01).
import type { Node } from 'web-tree-sitter';
import { readJson } from '../git/manifests.ts';
import type { Parsers } from '../parse/grammars.ts';
import { dottedName, firstCode, isComment, propertyName, unwrap } from '../parse/names.ts';
import { withTree } from '../parse/with-tree.ts';
import type { Framework } from './find-test-files.ts';

export interface ReadConfig {
  /** By key, its literal strings. The keys inside `test` of Vitest stand without that name. */
  values: ReadonlyMap<string, readonly string[]>;
  /** Nothing that could choose test files was left unread. */
  isComplete: boolean;
  /** For Vitest: it has a `test` object. */
  hasTest: boolean;
}

/** What could not be read at all. */
export const unread: ReadConfig = { values: new Map(), isComplete: false, hasTest: false };

/** The properties of an object, and whether these are all. */
interface Fields {
  properties: Map<string, Value>;
  isClosed: boolean;
}
/** A literal that a key can have, or `undefined` for any other value. */
type Value = string | string[] | Fields | undefined;

const isFields = (value: Value): value is Fields =>
  typeof value === 'object' && !Array.isArray(value);

function readFields(fields: Value, framework: Framework): ReadConfig {
  if (!isFields(fields)) return unread;
  const values = new Map<string, string[]>();
  let isComplete = true;
  const read = ({ properties, isClosed }: Fields, single: string[], listed: string[]) => {
    isComplete &&= isClosed && !properties.has('projects') && !properties.has('workspace');
    for (const key of [...single, ...listed]) {
      if (!properties.has(key)) continue;
      const value = properties.get(key);
      if (typeof value === 'string') values.set(key, [value]);
      else if (Array.isArray(value) && listed.includes(key)) values.set(key, value);
      else isComplete = false;
    }
  };

  if (framework === 'jest') {
    read(fields, ['rootDir'], ['testMatch', 'testRegex', 'testPathIgnorePatterns', 'roots']);
    const preset = fields.properties.get('preset');
    // The presets of `ts-jest` set no pattern.
    const setsNone = typeof preset === 'string' && /^ts-jest(?:\/|$)/.test(preset);
    if (fields.properties.has('preset') && !setsNone) isComplete = false;
    return { values, isComplete, hasTest: false };
  }
  read(fields, ['root'], []);
  const test = fields.properties.get('test');
  if (isFields(test)) read(test, ['dir'], ['include', 'exclude']);
  else if (fields.properties.has('test')) isComplete = false;
  return { values, isComplete, hasTest: isFields(test) };
}

/** `depth` is how many objects inside each other are read: no key that counts is deeper. */
function valueOfJson(json: unknown, depth = 2): Value {
  if (typeof json === 'string') return json;
  if (Array.isArray(json)) return json.every((each) => typeof each === 'string') ? json : undefined;
  if (typeof json !== 'object' || json === null || depth === 0) return undefined;
  const entries = Object.entries(json).map(
    ([name, value]) => [name, valueOfJson(value, depth - 1)] as const,
  );
  return { properties: new Map(entries), isClosed: true };
}

const escapes: Record<string, string> = {
  ...{ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' },
  ...{ '\n': '', '\r\n': '', '\u2028': '', '\u2029': '' },
};

/** The string that a literal stands for. */
function stringOf(node: Node): string | undefined {
  const isTemplate = node.type === 'template_string';
  if (node.type !== 'string' && !isTemplate) return undefined;
  if (node.namedChildren.some(({ type }) => type === 'template_substitution')) return undefined;
  let isValid = true;
  const value = node.text
    .slice(1, -1)
    .replace(
      /\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|(\r\n|[\s\S]))/g,
      (_, point?: string, unit?: string, byte?: string, char = '') => {
        const code = Number.parseInt(point ?? unit ?? byte ?? '', 16);
        if (Number.isNaN(code)) return escapes[char] ?? char;
        isValid &&= code <= 0x10ffff;
        return isValid ? String.fromCodePoint(code) : '';
      },
    );
  return isValid ? value : undefined;
}

/** The name of a property, or nothing when it is computed, has an escape or sets the prototype. */
function keyOf(node: Node): string | undefined {
  const name = node.type === 'string' ? stringOf(node) : propertyName(node);
  return name === '__proto__' || (node.type !== 'string' && name?.includes('\\'))
    ? undefined
    : name;
}

function valueOfNode(expression: Node | null, depth = 2): Value {
  const node = expression && unwrap(expression);
  if (node?.type === 'array') {
    const tokens = node.children.filter((each) => !isComment(each));
    const parts = tokens.filter(({ isNamed }) => isNamed);
    const strings = parts.flatMap((part) => stringOf(unwrap(part)) ?? []);
    const hasHole = tokens.some(({ type }, i) => type === ',' && !tokens[i - 1]?.isNamed);
    return strings.length === parts.length && !hasHole ? strings : undefined;
  }
  if (node?.type !== 'object' || depth === 0) return node ? stringOf(node) : undefined;

  const fields: Fields = { properties: new Map(), isClosed: true };
  for (const part of node.namedChildren) {
    if (isComment(part)) continue;
    const key = part.childForFieldName(part.type === 'method_definition' ? 'name' : 'key');
    const name =
      part.type === 'shorthand_property_identifier' ? part.text : key ? keyOf(key) : undefined;
    // A spread, or a key that is not known, can set any of them.
    if (name === undefined) fields.isClosed = false;
    else fields.properties.set(name, valueOfNode(part.childForFieldName('value'), depth - 1));
  }
  return fields;
}

/** The one value that the script exports by `export default` or `module.exports`. */
function exportedBy(root: Node): Node | undefined {
  const values: Node[] = [];
  for (const statement of root.namedChildren) {
    const value = statement.childForFieldName('value');
    if (statement.type === 'export_statement' && value) values.push(value);
    const assigned = statement.type === 'expression_statement' ? firstCode(statement) : undefined;
    const target = assigned?.childForFieldName('left');
    const right = assigned?.childForFieldName('right');
    if (
      assigned?.type === 'assignment_expression' &&
      target &&
      right &&
      dottedName(target) === 'module.exports'
    ) {
      values.push(right);
    }
  }
  // Another use of `module` can change it.
  const uses = root.descendantsOfType('identifier').filter(({ text }) => text === 'module');
  return values.length === 1 && uses.length <= 1 ? values[0] : undefined;
}

/** What a `const` of the file holds, if it is used nowhere else, so nothing can change it. */
function constantNamed(name: string, root: Node): Node | undefined {
  const uses = root
    .descendantsOfType(['identifier', 'shorthand_property_identifier'])
    .filter(({ text }) => text === name);
  if (uses.length !== 2) return undefined;
  return (
    root.namedChildren
      .filter((each) => each.type === 'lexical_declaration' && each.child(0)?.type === 'const')
      .flatMap((each) => each.namedChildren)
      .find((each) => each.childForFieldName('name')?.text === name)
      ?.childForFieldName('value') ?? undefined
  );
}

/** Whether the file declares `defineConfig` itself, which then can return anything. */
const hasOwnDefineConfig = (root: Node) =>
  root
    .descendantsOfType(['variable_declarator', 'function_declaration'])
    .some((each) => each.childForFieldName('name')?.text === 'defineConfig');

function valueOfScript(root: Node): Value {
  if (root.hasError) return undefined;
  let node = exportedBy(root);
  node &&= unwrap(node);
  if (node?.type === 'identifier') node = constantNamed(node.text, root);
  node &&= unwrap(node);
  if (
    node?.type === 'call_expression' &&
    node.childForFieldName('function')?.text === 'defineConfig' &&
    !hasOwnDefineConfig(root)
  ) {
    const passed = node.childForFieldName('arguments')?.namedChildren.filter((c) => !isComment(c));
    node = passed?.length === 1 ? passed[0] : undefined;
  }
  return node && valueOfNode(node);
}

/** What the configuration file at `path` says. */
export function readConfigText(
  path: string,
  text: string,
  framework: Framework,
  parsers: Parsers,
): ReadConfig {
  if (path.endsWith('.json')) return readFields(valueOfJson(readJson(text)), framework);
  const grammar = /\.[cm]?ts$/.test(path) ? 'typescript' : 'javascript';
  return readFields(withTree({ path, text }, grammar, parsers, valueOfScript), framework);
}

/** What the key `jest` of a `package.json` says. */
export const readJestKey = (value: unknown) => readFields(valueOfJson(value), 'jest');
