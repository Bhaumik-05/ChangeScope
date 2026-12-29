import { createHash } from 'node:crypto';
import type { Limitation, Range } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import { pushReversed } from './stack.ts';
import type { HtmlReference, ParseFile } from './types.ts';

/** The nodes that make up the markup. Everything between two of them is text. */
const markup = new Set([
  'doctype',
  'start_tag',
  'self_closing_tag',
  'end_tag',
  'erroneous_end_tag',
  'raw_text',
  'comment',
]);

/** Elements next to whose tags a browser shows no space. */
const blockElements = new Set(
  (
    'address article aside base blockquote body br caption col colgroup dd details dialog div dl ' +
    'dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hr html legend li ' +
    'link main menu meta nav noscript ol optgroup option p pre script section style summary ' +
    'table tbody td template tfoot th thead title tr ul'
  ).split(' '),
);

/** Elements whose text is shown as written. */
const verbatim = new Set(['pre', 'textarea']);

interface Attribute {
  name: string;
  value: string;
  /** Where the value starts, without its quotes. */
  start: number;
}

const tagName = (tag: Node) =>
  tag.namedChildren.find((c) => c.type.endsWith('tag_name'))?.text.toLowerCase() ?? '';

function attributesOf(tag: Node): Attribute[] {
  return tag.namedChildren
    .filter((c) => c.type === 'attribute')
    .map((attribute) => {
      const [name, written] = attribute.namedChildren;
      const value = written?.type === 'quoted_attribute_value' ? written.namedChildren[0] : written;
      return {
        name: name?.text.toLowerCase() ?? '',
        value: value?.text ?? '',
        start: value?.startIndex ?? attribute.endIndex,
      };
    });
}

/** The markup in source order. */
function markupOf(root: Node): Node[] {
  const found: Node[] = [];
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (markup.has(node.type)) found.push(node);
    else pushReversed(pending, node.namedChildren);
  }
  return found;
}

/** What a tag loads, and the attribute that holds its address. */
function loadedBy(tag: Node, attributes: readonly Attribute[]) {
  const element = tagName(tag);
  if (element === 'script') return { type: 'script', attribute: 'src' } as const;
  const rel = attributes.find((a) => a.name === 'rel')?.value.toLowerCase() ?? '';
  return element === 'link' && rel.split(/\s+/).includes('stylesheet')
    ? ({ type: 'stylesheet', attribute: 'href' } as const)
    : undefined;
}

/**
 * A tag written one way, whatever its case, quotes and layout. The address of a script or stylesheet
 * is put in `addresses` instead, when that is given.
 */
function canonicalTag(tag: Node, addresses?: string[]): string {
  const written = attributesOf(tag);
  const loaded = addresses && loadedBy(tag, written);
  const attributes = written.map(({ name, value }) => {
    // A class list is a set of names, so the space between them is layout.
    if (name === 'class') return [name, value.trim().split(/\s+/).join(' ')];
    const text = value.replaceAll('\r\n', '\n');
    if (name !== loaded?.attribute) return [name, text];
    addresses?.push(`${loaded.type} ${text}`);
    return [name];
  });
  const closing = tag.type === 'end_tag' || tag.type === 'erroneous_end_tag';
  return JSON.stringify([closing ? '/' : '', tagName(tag), attributes]);
}

/**
 * SHA-256 over the document as the page would render it: comments and layout are left out, a run
 * of space is one space, and there is none next to a block element. With `addresses`, those of the
 * scripts and stylesheets are left out and put there.
 */
function documentHash(nodes: readonly Node[], text: string, addresses?: string[]): string {
  const hash = createHash('sha256');
  let end = 0;
  let chunk = '';
  let shownAsWritten = 0;
  let afterBlock = true;

  function addText(beforeBlock: boolean) {
    let shown = chunk.replaceAll('\r\n', '\n');
    if (shownAsWritten === 0) {
      // The space characters of HTML; a no-break space is not one of them.
      shown = shown.replace(/[ \t\n\f\r]+/g, ' ');
      if (afterBlock) shown = shown.replace(/^ /, '');
      if (beforeBlock) shown = shown.replace(/ $/, '');
    }
    if (shown !== '') hash.update(`text ${JSON.stringify(shown)};`);
    chunk = '';
  }

  for (const node of nodes) {
    chunk += text.slice(end, node.startIndex);
    end = node.endIndex;
    if (node.type === 'comment') continue;
    if (node.type === 'raw_text') {
      // Inline code is not analyzed, so it is compared as written.
      addText(true);
      hash.update(`code ${JSON.stringify(node.text.replaceAll('\r\n', '\n').trim())};`);
      continue;
    }
    const name = node.type === 'doctype' ? '' : tagName(node);
    const block = node.type === 'doctype' || blockElements.has(name);
    addText(block);
    afterBlock = block;
    if (node.type === 'doctype') {
      hash.update(`doctype ${JSON.stringify(node.text.toLowerCase().replace(/\s+/g, ' '))};`);
      continue;
    }
    hash.update(`tag ${canonicalTag(node, addresses)};`);
    if (verbatim.has(name)) {
      if (node.type === 'start_tag') shownAsWritten += 1;
      else if (node.type === 'end_tag') shownAsWritten = Math.max(shownAsWritten - 1, 0);
    }
  }
  chunk += text.slice(end);
  addText(true);
  return hash.digest('hex');
}

/** How a server or a framework marks what it fills in. */
const templateMarks: [open: string, close: string][] = [
  ['{{', '}}'],
  ['{%', '%}'],
  ['{#', '#}'],
  ['<%', '%>'],
  ['<?', '?>'],
  ['${', '}'],
];
const opening = /\{[{%#]|<[%?]|\$\{/g;

/** The value with what a template fills in blanked, so that the names beside it keep their places. */
function blankTemplates(value: string): string {
  let result = '';
  let end = 0;
  // A closing mark that is missing is not searched for again: that would take quadratic time.
  const unclosed = new Set<string>();
  for (const found of value.matchAll(opening)) {
    const [open, close] = templateMarks.find(([mark]) => mark === found[0]) ?? [];
    if (!open || !close || found.index < end || unclosed.has(close)) continue;
    const at = value.indexOf(close, found.index + open.length);
    if (at < 0) {
      unclosed.add(close);
      continue;
    }
    const after = at + close.length;
    result += value.slice(end, found.index) + '\0'.repeat(after - found.index);
    end = after;
  }
  return result + value.slice(end);
}

/** The references of one tag: what it loads, and its literal ids and class names. */
function referencesOf(tag: Node, rangeAt: (start: number, end: number) => Range): HtmlReference[] {
  const attributes = attributesOf(tag);
  const loaded = loadedBy(tag, attributes);

  return attributes.flatMap(({ name, value, start }): HtmlReference[] => {
    const type =
      name === loaded?.attribute ? loaded.type : name === 'id' || name === 'class' ? name : null;
    if (!type) return [];
    const literal = blankTemplates(value);
    const names =
      type === 'class'
        ? [...literal.matchAll(/\S+/g)].map((m) => ({ text: m[0], offset: m.index }))
        : [{ text: literal, offset: 0 }];
    return names
      .filter(({ text }) => text !== '')
      .flatMap(({ text, offset }): HtmlReference[] => {
        const range = rangeAt(start + offset, start + offset + text.length);
        if (!text.includes('\0')) return [{ type, value: text, range }];
        // What is loaded is still recorded, so that it can be reported as unresolved.
        return type === 'script' || type === 'stylesheet' ? [{ type, range }] : [];
      });
  });
}

const isStartTag = (node: Node) => node.type === 'start_tag' || node.type === 'self_closing_tag';

/** Whether the file has an inline script or style, or an event attribute. */
function hasInlineCode(nodes: readonly Node[]): boolean {
  return nodes.some((node, i) => {
    if (node.type === 'raw_text') {
      // The raw text of a script that has a `src` is ignored by the browser.
      const tag = nodes[i - 1];
      const loaded = tag && attributesOf(tag).some((a) => a.name === 'src');
      return !loaded && node.text.trim() !== '';
    }
    return isStartTag(node) && attributesOf(node).some((a) => /^on[a-z]+$/.test(a.name));
  });
}

/** The parts of a document that are compared apart (F06). */
export interface DocumentParts {
  /** The hash of everything but the addresses. */
  markup: string;
  /** What each script and stylesheet is loaded from, as written, in source order. */
  addresses: string[];
}

export function documentParts(root: Node, text: string): DocumentParts {
  const addresses: string[] = [];
  return { markup: documentHash(markupOf(root), text, addresses), addresses };
}

/** What an HTML file refers to, what it holds that is not analyzed, and its hash. */
export function htmlDocument(
  file: ParseFile,
  root: Node,
  text: string,
  rangeAt: (start: number, end: number) => Range,
): { references: HtmlReference[]; limitations: Limitation[]; contentHash: string } {
  const nodes = markupOf(root);
  return {
    references: nodes.filter(isStartTag).flatMap((tag) => referencesOf(tag, rangeAt)),
    limitations: hasInlineCode(nodes)
      ? [
          {
            code: 'INLINE_CODE_NOT_ANALYZED',
            message: 'Inline scripts, styles and event attributes are not analyzed.',
            path: file.path,
          },
        ]
      : [],
    contentHash: documentHash(nodes, text),
  };
}
