/*
 * The text of a selector, written one way whatever its layout, quotes and comments: it is the name
 * of a style rule, so a formatter must not change it (FR-10).
 */

const quoted = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/.source;
/** `[name]` or `[name=value i]`, with any space in it. */
const attribute = new RegExp(
  `^\\s*([^\\s~|^$*=]+)\\s*(?:([~|^$*]?=)\\s*(${quoted}|[^\\s"']+)\\s*([iIsS])?\\s*)?$`,
);

const inDoubleQuotes = (value: string) => {
  const bare = /^["']/.test(value) ? value.slice(1, -1) : value;
  return `"${bare.replace(/\\'/g, "'").replace(/(\\.)|"/g, (_, pair) => pair ?? '\\"')}"`;
};

/** Where the string, comment or bracket that starts at `at` ends. */
function endOfPart(text: string, at: number): number {
  const open = text[at];
  if (open === '/') {
    const close = text.indexOf('*/', at + 2);
    return close < 0 ? text.length : close + 2;
  }
  const close = open === '[' ? ']' : open;
  let i = at + 1;
  while (i < text.length && text[i] !== close) {
    if (text[i] === '\\') i += 2;
    else if (open === '[' && (text[i] === '"' || text[i] === "'")) i = endOfPart(text, i);
    else i += 1;
  }
  return Math.min(i + 1, text.length);
}

/** The argument of `:nth-child(…)` and the like, as written but for its spacing. */
function endOfArgument(text: string, at: number): number {
  let depth = 0;
  for (let i = at; i < text.length; i += 1) {
    if (text[i] === '"' || text[i] === "'") i = endOfPart(text, i) - 1;
    else if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

export function selectorName(text: string): string {
  const pieces: string[] = [];
  /** Whether space was passed that may still be a descendant combinator. */
  let space = false;
  /** Whether what was last written takes no space after it. */
  let closed = true;
  /** The end of what has been written, to see which pseudo-class a `(` belongs to. */
  let word = '';
  const write = (piece: string, after = false) => {
    if (space && !closed) pieces.push(' ');
    pieces.push(piece);
    space = false;
    closed = after;
    word = `${word}${piece}`.slice(-32);
  };
  /** A combinator or a comma, which has its own spacing. */
  const between = (piece: string) => {
    space = false;
    write(piece, true);
  };

  for (let i = 0; i < text.length; ) {
    const c = text[i] as string;
    if (c === '/' && text[i + 1] === '*') {
      i = endOfPart(text, i);
    } else if (/\s/.test(c)) {
      space = true;
      i += 1;
    } else if (c === '>' || c === '+' || c === '~') {
      between(pieces.length > 0 ? ` ${c} ` : `${c} `);
      i += 1;
    } else if (c === ',') {
      between(', ');
      i += 1;
    } else if (c === '"' || c === "'" || c === '[') {
      const end = endOfPart(text, i);
      const written = text.slice(i, end);
      const [, name, operator, value, flag] =
        (c === '[' && attribute.exec(written.slice(1, -1))) || [];
      if (c !== '[') write(inDoubleQuotes(written));
      else if (name === undefined) write(written);
      else {
        const test = operator && value ? `${operator}${inDoubleQuotes(value)}` : '';
        write(`[${name}${test}${flag ? ` ${flag}` : ''}]`);
      }
      i = end;
    } else if (c === '(' && /:nth-[\w-]*$/.test(word)) {
      const end = endOfArgument(text, i);
      space = false;
      const argument = text.slice(i, end).replace(/\/\*[\s\S]*?\*\//g, '');
      write(argument.replace(/\s+/g, ' '));
      i = end;
    } else if (c === '(') {
      space = false;
      write(c, true);
      i += 1;
    } else if (c === ')') {
      space = false;
      write(c);
      i += 1;
    } else {
      const length = c === '\\' ? 2 : 1;
      write(text.slice(i, i + length));
      i += length;
    }
  }
  return pieces.join('');
}
