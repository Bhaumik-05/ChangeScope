import type { Entity, EntityKind, Range } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import { createEntity, numberKeys } from './entity.ts';
import { contentHash } from './hash.ts';
import { endOf } from './script.ts';
import { selectorName } from './selector.ts';
import { pushReversed } from './stack.ts';
import type { ImportRecord, ParseFile } from './types.ts';

interface Rule {
  node: Node;
  /** The at-rules and the rules around it, outermost first: what it applies under. */
  context: Node[];
  /** The blocks of those at-rules, which are not part of their conditions. */
  blocks: number[];
  nested: boolean;
}

interface Stylesheet {
  rules: Rule[];
  /** At-rules with a block, each before what it holds. */
  statements: Node[];
  imports: Node[];
}

/** Deeper nesting than any written by hand: the conditions of each rule are all those around it. */
const maxNesting = 256;

function read(root: Node): Stylesheet {
  const found: Stylesheet = { rules: [], statements: [], imports: [] };
  const pending = [{ node: root, context: [] as Node[], blocks: [] as number[], nested: false }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node } = next;
    let { context, blocks, nested } = next;
    if (context.length > maxNesting) throw new RangeError('The rules are nested too deeply.');
    if (node.type === 'rule_set') {
      found.rules.push({ node, context, blocks, nested });
      const selectors = selectorsOf(node);
      if (selectors) context = [...context, selectors];
      nested = true;
    } else {
      if (node.type === 'import_statement') found.imports.push(node);
      const block = node.namedChildren.find((c) => c.type === 'block');
      if (block) {
        found.statements.push(node);
        context = [...context, node];
        blocks = [...blocks, block.id];
      }
    }
    pushReversed(
      pending,
      node.namedChildren.map((child) => ({ node: child, context, blocks, nested })),
    );
  }
  return found;
}

const selectorsOf = (rule: Node) => rule.namedChildren.find((c) => c.type === 'selectors');

/** The class and ID names that a selector mentions, such as `.banner` and `#total`. */
function namesIn(selectors: Node): string[] {
  const names = new Set<string>();
  for (const node of selectors.descendantsOfType(['class_selector', 'id_selector'])) {
    const isClass = node?.type === 'class_selector';
    const name = node?.namedChildren.find((c) => c.type === (isClass ? 'class_name' : 'id_name'));
    if (name) names.add(`${isClass ? '.' : '#'}${name.text}`);
  }
  return [...names];
}

/** The rules without an error, in source order, each with the names that its selector mentions. */
function namedRules({ rules }: Stylesheet) {
  return rules.flatMap((rule) => {
    const selectors = selectorsOf(rule.node);
    return rule.node.hasError || !selectors ? [] : [{ rule, selectors, names: namesIn(selectors) }];
  });
}

/**
 * The text of the rules that mention each class and ID name, in source order (F06). A rule inside
 * another one for the same name is part of its text. `source` is the text that the offsets of the
 * tree point into, with its comments.
 */
export function selectorTexts(root: Node, source: string): Map<string, string> {
  const texts = new Map<string, { written: string[]; end: number }>();
  for (const { rule, names } of namedRules(read(root))) {
    const start = rule.node.startIndex;
    const end = endOf(rule.node);
    for (const name of names) {
      const held = texts.get(name) ?? { written: [], end: 0 };
      if (start < held.end) continue;
      held.written.push(source.slice(start, end));
      held.end = end;
      texts.set(name, held);
    }
  }
  return new Map([...texts].map(([name, { written }]) => [name, written.join('\n')]));
}

/** The rules of the stylesheet, and the at-rules that hold nothing but rules. */
function ruleNodes({ rules, statements }: Stylesheet): Set<number> {
  const declared = new Set(rules.filter((r) => !r.node.hasError).map((r) => r.node.id));
  // Innermost first, so that an at-rule inside another is already known.
  for (const statement of statements.toReversed()) {
    const block = statement.namedChildren.find((c) => c.type === 'block');
    const inside = block?.namedChildren.filter((c) => c.type !== 'comment') ?? [];
    if (inside.length > 0 && inside.every((c) => declared.has(c.id))) declared.add(statement.id);
  }
  return declared;
}

/** `@import url(…)`, with or without quotes. Sticky, so that it looks at one statement only. */
const importUrl = /@import\s*url\(\s*(?:(?:"([^"\n]*)"|'([^'\n]*)'|([^)"'\s]+))\s*)?\)/iy;

function importOf(
  statement: Node,
  text: string,
  rangeAt: (s: number, e: number) => Range,
): ImportRecord {
  // Either a string, or `url(…)` around a string or a bare path.
  const written = statement.descendantsOfType(['string_value', 'plain_value'])[0];
  importUrl.lastIndex = statement.startIndex;
  const url = importUrl.exec(text);
  const specifier =
    url?.[1] ??
    url?.[2] ??
    url?.[3] ??
    (written?.type === 'string_value' ? written.text.slice(1, -1) : (written?.text ?? undefined));
  return {
    ...(specifier !== undefined && { specifier }),
    names: [],
    range: rangeAt(statement.startIndex, endOf(statement)),
  };
}

/**
 * The selectors and style rules of a stylesheet, its `@import`s, and the nodes of its rules, which
 * are not part of the file's own tokens (FR-10).
 */
export function cssEntities(
  commitSha: string,
  file: ParseFile,
  root: Node,
  text: string,
  rangeAt: (start: number, end: number) => Range,
): { entities: Entity[]; declared: Set<number>; imports: ImportRecord[] } {
  const stylesheet = read(root);

  const hashes = new Map<string, string>();
  const hashOf = (rules: readonly Rule[]) => {
    const key = rules.map((rule) => rule.node.id).join(' ');
    const hash =
      hashes.get(key) ??
      contentHash(
        rules.flatMap((rule) => [...rule.context, rule.node]),
        text,
        new Set(rules.flatMap((rule) => rule.blocks)),
      );
    hashes.set(key, hash);
    return hash;
  };

  function entity(kind: EntityKind, name: string, rules: [Rule, ...Rule[]]): Entity {
    const [first] = rules;
    return createEntity(commitSha, {
      kind,
      name,
      qualifiedName: name,
      layer: file.layer,
      package: file.package,
      path: file.path,
      range: rangeAt(first.node.startIndex, endOf(first.node)),
      exported: false,
      contentHash: hashOf(rules),
      details: { type: 'style', selector: name },
    });
  }

  const mentions = new Map<string, [Rule, ...Rule[]]>();
  const styleRules: Entity[] = [];
  for (const { rule, selectors, names } of namedRules(stylesheet)) {
    for (const name of names) {
      const earlier = mentions.get(name);
      if (earlier) earlier.push(rule);
      else mentions.set(name, [rule]);
    }
    // A nested rule without a class or ID is part of the rule around it.
    if (names.length === 0 && !rule.nested) {
      styleRules.push(
        entity('style-rule', selectorName(text.slice(selectors.startIndex, selectors.endIndex)), [
          rule,
        ]),
      );
    }
  }

  const selectors = [...mentions].map(([name, rules]) => entity('selector', name, rules));
  return {
    entities: [...selectors, ...numberKeys(commitSha, styleRules)],
    declared: ruleNodes(stylesheet),
    imports: stylesheet.imports.map((statement) => importOf(statement, text, rangeAt)),
  };
}
