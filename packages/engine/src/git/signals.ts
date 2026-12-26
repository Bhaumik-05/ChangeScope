// What F02 reads from a script file to decide its role: the modules it imports and two Mongoose
// signals. The file is parsed as text and nothing in it is run (NFR-01).
import type { Node } from 'web-tree-sitter';
import type { Parsers } from '../parse/grammars.ts';
import { lineIndex } from '../parse/positions.ts';
import { importsOf } from '../parse/records.ts';
import { parseRepaired } from '../parse/repair.ts';
import type { Grammar } from '../parse/types.ts';

export interface Signals {
  /** The names of the imported modules, in the order of first appearance. */
  modules: string[];
  /** Calls a function named `model`. */
  callsModel: boolean;
  /** Constructs a `Schema`. */
  constructsSchema: boolean;
}

export const noSignals: Signals = { modules: [], callsModel: false, constructsSchema: false };

const grammarOfType = new Map<string, Grammar>([
  ['js', 'javascript'],
  ['jsx', 'javascript'],
  ['ts', 'typescript'],
  ['tsx', 'tsx'],
]);

/** `a` of `a/b`, `@a/b` of `@a/b/c`, and nothing for a path. */
function moduleName(specifier: string): string | undefined {
  if (specifier.startsWith('.') || specifier.startsWith('/')) return undefined;
  return specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/');
}

/** The name that a call or a `new` uses: `model` of `model()` and of `db.model()`. */
function usedName(used: Node | null): string | undefined {
  if (used?.type === 'member_expression') return used.childForFieldName('property')?.text;
  return used?.type === 'identifier' ? used.text : undefined;
}

/** `undefined` for a file that is not a script. A syntax error leaves what the parser found. */
export function scanScript(parsers: Parsers, fileType: string, text: string): Signals | undefined {
  const grammar = grammarOfType.get(fileType);
  const parser = grammar && parsers.get(grammar);
  if (!grammar || !parser) return undefined;
  const source = text.replace(/^\uFEFF/, '');
  const tree = parseRepaired(parser, source, grammar);
  if (!tree) return noSignals;

  try {
    const names = importsOf(tree.rootNode, lineIndex(source)).flatMap(
      ({ specifier }) => (specifier && moduleName(specifier)) || [],
    );
    const found: Signals = { ...noSignals, modules: [...new Set(names)] };
    const calls = tree.rootNode.descendantsOfType(['call_expression', 'new_expression']);
    for (const node of calls) {
      if (node.type === 'call_expression') {
        found.callsModel ||= usedName(node.childForFieldName('function')) === 'model';
      } else {
        found.constructsSchema ||= usedName(node.childForFieldName('constructor')) === 'Schema';
      }
    }
    return found;
  } finally {
    tree.delete();
  }
}
