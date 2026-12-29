import type { Node } from 'web-tree-sitter';
import { elements } from './component.ts';
import { cssEntities } from './css.ts';
import type { Parsers } from './grammars.ts';
import { contentHash } from './hash.ts';
import { type DocumentParts, documentParts } from './html.ts';
import { commonJsAssignment, firstCode, isComment, isImportBinding, unwrap } from './names.ts';
import { isCallable } from './nested.ts';
import { lineIndex } from './positions.ts';
import { type Declaration, signatureTypes } from './script.ts';
import { scriptEntities } from './script-entities.ts';
import { pushReversed } from './stack.ts';
import type { Grammar, ParseFile } from './types.ts';
import { withTree } from './with-tree.ts';

/** The hashes of the parts of a function or method. */
export interface CallableParts {
  /** The parameters without the values of their defaults, and the return type; of overloads too. */
  signature: string;
  /** The value of each default. */
  defaults: string[];
  /** The body without its JSX. */
  body: string;
  /** The JSX of the body. */
  markup: string;
  /** The JSX in the values of the defaults. */
  defaultMarkup: string;
}

/**
 * The hashes of the parts of one declaration (F06). Each is a `contentHash`, so comments, layout
 * and quotes count exactly as little as they do in the hash of the entity.
 */
export interface EntityParts {
  /** Everything but the `export` and `default` keywords. */
  own: string;
  /** How the declaration itself is exported. An export list does not count. */
  exportedAs: 'nothing' | 'export' | 'default';
  callable?: CallableParts;
}

/** The parts of a file, and those of the entities in it that were asked for. */
export interface FileParts {
  /** By key. Only the entities of a script have parts. */
  entities: ReadonlyMap<string, EntityParts>;
  /** The hash of the file's own tokens outside import and export statements; not of a document. */
  body?: string;
  document?: DocumentParts;
}

const classTypes = new Set(['class_declaration', 'abstract_class_declaration', 'class']);
const exportKeywords = new Set(['export', 'default']);

/** The parts of a declaration without `export` and `default`, or the statement they make. */
function withoutExport(parts: readonly Node[]): Node[] {
  return parts
    .flatMap((part) => (part.type === 'export_statement' ? part.children : [part]))
    .filter((node) => !exportKeywords.has(node.type) && node.type !== ';' && !isComment(node));
}

function exportedAs(parts: readonly Node[]): EntityParts['exportedAs'] {
  const keywords = new Set(
    parts.flatMap((part) =>
      part.type === 'export_statement' ? part.children.map((c) => c.type) : [part.type],
    ),
  );
  if (keywords.has('default')) return 'default';
  return keywords.has('export') ? 'export' : 'nothing';
}

/** The hash of a declaration without the keywords that export it. */
function ownHash(parts: readonly Node[], text: string, declared: ReadonlySet<number>): string {
  const nodes = withoutExport(parts);
  // A decorator is in the class, or beside it when `export` follows. It is put first in both cases.
  const decorators = nodes
    .filter((node) => classTypes.has(node.type))
    .flatMap((node) => node.namedChildren.filter((c) => c.type === 'decorator'));
  if (decorators.length === 0) return contentHash(nodes, text, declared);
  const excluded = new Set([...declared, ...decorators.map((node) => node.id)]);
  return contentHash([...decorators, ...nodes], text, excluded);
}

/** The overloads of a function or method, then the function itself. */
function signatureNodes({ parts, value }: Declaration): Node[] {
  const overloads = parts.flatMap((part) => {
    let node: Node | undefined = part;
    while (node?.type === 'export_statement' || node?.type === 'ambient_declaration') {
      node = node.childForFieldName('declaration') ?? firstCode(node);
    }
    return node && signatureTypes.has(node.type) && node.id !== value.id ? [node] : [];
  });
  return [...overloads, value];
}

/** The parameters of a function; `x => x` has one and no list. */
function parametersOf(fn: Node): Node[] {
  const single = fn.childForFieldName('parameter');
  if (single) return [single];
  return (fn.childForFieldName('parameters')?.namedChildren ?? [])
    .filter((node) => !isComment(node))
    .map((node) => {
      // TypeScript wraps a parameter in a list, so that `(x) => x` differs from `x => x`.
      const only = node.type === 'required_parameter' && node.childCount === 1 && node.firstChild;
      return only && only.type === 'identifier' ? only : node;
    });
}

/** The values of the defaults of a parameter, those inside a destructuring included. */
function defaultsOf(parameter: Node): Node[] {
  const found: Node[] = [];
  const pending = [parameter];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    let value: Node | null = null;
    if (node.type === 'required_parameter' || node.type === 'optional_parameter') {
      value = node.childForFieldName('value');
    } else if (node.type === 'assignment_pattern' || node.type === 'object_assignment_pattern') {
      value = node.childForFieldName('right');
    }
    if (value) found.push(value);
    pushReversed(
      pending,
      node.namedChildren.filter((c) => c.id !== value?.id),
    );
  }
  return found;
}

/**
 * The outermost JSX under a node, without that of nested entities. `whole` holds the ID of each with
 * the parentheses around it, which say nothing once the JSX is taken out.
 */
function jsxOf(root: Node, declared: ReadonlySet<number>): { jsx: Node[]; whole: number[] } {
  const jsx: Node[] = [];
  const whole: number[] = [];
  const pending: { node: Node; outer: Node }[] = [{ node: root, outer: root }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, outer } = next;
    if (elements.has(node.type)) {
      jsx.push(node);
      whole.push(outer.id);
      continue;
    }
    const inside = node.namedChildren.filter((c) => !isComment(c) && !declared.has(c.id));
    const wraps = node.type === 'parenthesized_expression' && inside.length === 1;
    pushReversed(
      pending,
      inside.map((child) => ({ node: child, outer: wraps ? outer : child })),
    );
  }
  return { jsx, whole };
}

/** `leftOut` holds what the bodies of the file leave out: nested entities, and JSX found so far. */
function callableParts(
  declaration: Declaration,
  text: string,
  declared: ReadonlySet<number>,
  leftOut: Set<number>,
): CallableParts {
  const values: Node[] = [];
  const signatures = signatureNodes(declaration).map((fn) => {
    const parameters = parametersOf(fn);
    const defaults = parameters.flatMap(defaultsOf);
    values.push(...defaults);
    const returned = fn.childForFieldName('return_type');
    const nodes = returned ? [...parameters, returned] : parameters;
    // What is left of a default is its `=`.
    return contentHash(nodes, text, new Set(defaults.map((node) => node.id)));
  });

  const body = declaration.value.childForFieldName('body');
  const { jsx, whole } = body ? jsxOf(body, declared) : { jsx: [], whole: [] };
  for (const id of whole) leftOut.add(id);
  const code = body && !leftOut.has(body.id) ? [body] : [];
  return {
    signature: signatures.join(' '),
    defaults: values.map((value) => contentHash([value], text, declared)),
    body: contentHash(code, text, leftOut),
    markup: contentHash(jsx, text, declared),
    defaultMarkup: contentHash(
      values.flatMap((value) => jsxOf(value, declared).jsx),
      text,
      declared,
    ),
  };
}

/** Whether an `export` statement exports a list, a module or an expression, not a declaration. */
const exportsNoDeclaration = (statement: Node) =>
  statement.childForFieldName('source') !== null ||
  statement.childForFieldName('value') !== null ||
  statement.children.some((c) => c.type === 'export_clause' || c.type === '=');

/**
 * The import and export statements of a file, whose changes its records tell. One inside another
 * statement is part of that statement too, so only those of the module itself are here.
 */
function importsAndExports(root: Node): number[] {
  return root.namedChildren.flatMap((statement) => {
    if (statement.type === 'import_statement') return [statement.id];
    if (statement.type === 'expression_statement') {
      return commonJsAssignment(firstCode(statement) ?? null) ? [statement.id] : [];
    }
    if (statement.type === 'export_statement' && exportsNoDeclaration(statement)) {
      return [statement.id];
    }
    const variables =
      statement.type === 'export_statement'
        ? statement.childForFieldName('declaration')
        : statement;
    return (variables?.namedChildren ?? [])
      .filter((node) => {
        const written = node.type === 'variable_declarator' && node.childForFieldName('value');
        if (!written) return false;
        const value = unwrap(written);
        return isImportBinding(commonJsAssignment(value)?.value ?? value);
      })
      .map((node) => node.id);
  });
}

const bodyHash = (root: Node, text: string, declared: ReadonlySet<number>) =>
  contentHash([root], text, new Set([...declared, ...importsAndExports(root)]));

/**
 * The parts of a file, and of each of its entities whose key is in `wanted`. The file is parsed
 * again, because the index holds only the hash of each whole entity.
 */
export function partsOfFile(
  file: ParseFile,
  grammar: Grammar,
  parsers: Parsers,
  wanted: ReadonlySet<string>,
): FileParts {
  return withTree(file, grammar, parsers, (root, text) => {
    if (grammar === 'html') return { entities: new Map(), document: documentParts(root, text) };
    if (grammar === 'css') {
      const { declared } = cssEntities('', file, root, text, lineIndex(text));
      return { entities: new Map(), body: bodyHash(root, text, declared) };
    }
    const { entities, found, declared } = scriptEntities('', file, root, text, lineIndex(text));
    // The names of one destructuring share their tokens, which are hashed once.
    const hashes = new Map<string, string>();
    const parts = new Map<string, EntityParts>();
    // One set for all bodies: a copy for each would take the square of the time in a large file.
    const leftOut = new Set(declared);
    for (const [i, declaration] of found.entries()) {
      const key = entities[i]?.key;
      if (key === undefined || !wanted.has(key)) continue;
      const nodes = declaration.parts;
      const id = nodes.map((node) => node.id).join(' ');
      const own = hashes.get(id) ?? ownHash(nodes, text, declared);
      hashes.set(id, own);
      parts.set(key, {
        own,
        exportedAs: exportedAs(nodes),
        ...(isCallable(declaration) && {
          callable: callableParts(declaration, text, declared, leftOut),
        }),
      });
    }
    return { entities: parts, body: bodyHash(root, text, declared) };
  });
}
