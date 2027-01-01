// Regular expressions of the analyzed repository (F09 spec, "Reading a configuration"; NFR-03).
// They are never given to `RegExp`, which can take exponential time. A state machine reads the text
// once and visits each state at most once for each character, so its time is bounded by the size of
// the pattern and the text. What it refuses is decided from the pattern alone (NFR-04).
import { type AST, RegExpParser } from '@eslint-community/regexpp';

export type PathMatcher = (path: string) => boolean;

/**
 * The size that all patterns matched against one file may have together, and the most characters of
 * one. The size is the number of ways from one state to another, because each can cost time.
 */
const MAX_SIZE = 5_000;

/** What is left of the size. Patterns that are compiled with the same budget share it. */
export interface Budget {
  left: number;
}
export const newBudget = (): Budget => ({ left: MAX_SIZE });

/** Groups inside groups. The limit keeps reading a pattern within the stack of every computer. */
const MAX_DEPTH = 100;

/** Thrown while a pattern is built, and never outside this file. */
class Refused extends Error {}

/** Whether a pattern or glob has too many groups inside each other. */
function isTooDeep(source: string): boolean {
  let depth = 0;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '\\') i += 1;
    else if (char === '(' && ++depth > MAX_DEPTH) return true;
    else if (char === ')') depth = Math.max(0, depth - 1);
  }
  return false;
}

/** Whether a pattern or glob, as it is in the configuration, is refused before it is read. */
export const isTooLarge = (source: string) => source.length > MAX_SIZE || isTooDeep(source);

type Interval = readonly [from: number, to: number];

const LAST_UNIT = 0xffff;
const digits: Interval[] = [[48, 57]];
const wordUnits: Interval[] = [...digits, [65, 90], [95, 95], [97, 122]];
const spaces: Interval[] = [
  ...([
    [9, 13],
    [32, 32],
    [0xa0, 0xa0],
    [0x1680, 0x1680],
    [0x2000, 0x200a],
  ] as const),
  ...([
    [0x2028, 0x2029],
    [0x202f, 0x202f],
    [0x205f, 0x205f],
    [0x3000, 0x3000],
  ] as const),
  [0xfeff, 0xfeff],
];
const lineEnds: Interval[] = [
  [10, 10],
  [13, 13],
  [0x2028, 0x2029],
];

/** Sorted, without an overlap. */
function merged(intervals: readonly Interval[]): Interval[] {
  const result: [number, number][] = [];
  for (const [from, to] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else result.push([from, to]);
  }
  return result;
}

/** Every other code unit. */
function complement(intervals: readonly Interval[]): Interval[] {
  const result: Interval[] = [];
  let next = 0;
  for (const [from, to] of merged(intervals)) {
    if (from > next) result.push([next, from - 1]);
    next = to + 1;
  }
  if (next <= LAST_UNIT) result.push([next, LAST_UNIT]);
  return result;
}

function includes(intervals: readonly Interval[], unit: number): boolean {
  let [low, high] = [0, intervals.length - 1];
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [from, to] = intervals[middle] as Interval;
    if (unit < from) high = middle - 1;
    else if (unit > to) low = middle + 1;
    else return true;
  }
  return false;
}

/** The code units that one element of a pattern or of a class stands for. */
function unitsOf(
  node: AST.Character | AST.CharacterSet | AST.CharacterClass | AST.CharacterClassElement,
): Interval[] {
  const signed = (units: readonly Interval[], negate: boolean) =>
    negate ? complement(units) : merged(units);
  switch (node.type) {
    case 'Character':
      return [[node.value, node.value]];
    case 'CharacterClassRange':
      return [[node.min.value, node.max.value]];
    case 'CharacterClass':
      return signed(node.elements.flatMap(unitsOf), node.negate);
    case 'CharacterSet':
      if (node.kind === 'any') return complement(lineEnds);
      if (node.kind === 'digit') return signed(digits, node.negate);
      if (node.kind === 'space') return signed(spaces, node.negate);
      if (node.kind === 'word') return signed(wordUnits, node.negate);
  }
  // Only with a flag, which no pattern has.
  throw new Refused();
}

/** A condition on a place in the text. */
type Condition =
  | { kind: 'start' }
  | { kind: 'end' }
  | { kind: 'word'; negate: boolean }
  | { kind: 'ahead'; negate: boolean; machine: Machine };

/** From `start` the pattern, or the part inside a lookahead, is read to `accept`. */
interface Machine {
  start: number;
  accept: number;
}

/** What leads into a state: from another one freely or on a condition, or over a code unit. */
interface Incoming {
  free: { from: number; condition?: number }[];
  over: { from: number; units: number }[];
}

/** The states of a pattern. Each is made with the one that follows it already known. */
class Builder {
  readonly incoming: Incoming[] = [];
  readonly classes: Interval[][] = [];
  readonly conditions: Condition[] = [];
  readonly #classIds = new Map<string, number>();
  readonly #budget: Budget;

  constructor(budget: Budget) {
    this.#budget = budget;
  }

  /** A state with `ways` ways out of it. One with none counts as one. */
  state(ways = 1): number {
    this.#budget.left -= Math.max(ways, 1);
    if (this.#budget.left < 0) throw new Refused();
    return this.incoming.push({ free: [], over: [] }) - 1;
  }

  /** A state from which each of `targets` is reached without reading. */
  fork(...targets: number[]): number {
    const from = this.state(targets.length);
    for (const target of targets) this.#into(target).free.push({ from });
    return from;
  }

  #into(state: number): Incoming {
    return this.incoming[state] as Incoming;
  }

  #on(condition: Condition, next: number): number {
    const from = this.state();
    this.#into(next).free.push({ from, condition: this.conditions.push(condition) - 1 });
    return from;
  }

  #over(intervals: Interval[], next: number): number {
    const key = intervals.join();
    const units = this.#classIds.get(key) ?? this.classes.push(intervals) - 1;
    this.#classIds.set(key, units);
    const from = this.state();
    this.#into(next).over.push({ from, units });
    return from;
  }

  machine(alternatives: readonly AST.Alternative[]): Machine {
    const accept = this.state();
    return { start: this.#anyOf(alternatives, accept), accept };
  }

  #anyOf(alternatives: readonly AST.Alternative[], next: number): number {
    return this.fork(
      ...alternatives.map(({ elements }) =>
        elements.reduceRight((after, element) => this.#element(element, after), next),
      ),
    );
  }

  /** The state from which `node` and then what follows `next` is read. */
  #element(node: AST.Element, next: number): number {
    switch (node.type) {
      case 'Character':
      case 'CharacterSet':
      case 'CharacterClass':
        return this.#over(unitsOf(node), next);
      case 'CapturingGroup':
        return this.#anyOf(node.alternatives, next);
      case 'Group':
        if (node.modifiers) throw new Refused();
        return this.#anyOf(node.alternatives, next);
      case 'Quantifier':
        return this.#repeat(node, next);
      case 'Assertion': {
        if (node.kind === 'lookbehind') throw new Refused();
        if (node.kind === 'word') return this.#on({ kind: node.kind, negate: node.negate }, next);
        if (node.kind !== 'lookahead') return this.#on({ kind: node.kind }, next);
        const machine = this.machine(node.alternatives);
        return this.#on({ kind: 'ahead', negate: node.negate, machine }, next);
      }
    }
    // A back reference, or what only a flag allows.
    throw new Refused();
  }

  #repeat({ element, min, max }: AST.Quantifier, next: number): number {
    let after = next;
    if (max === Number.POSITIVE_INFINITY) {
      // The way into the element is the second one.
      after = this.state(2);
      this.#into(next).free.push({ from: after });
      this.#into(this.#element(element, after)).free.push({ from: after });
    } else {
      for (let i = min; i < max; i += 1) after = this.fork(this.#element(element, after), next);
    }
    // Each round makes a state, so that the limit ends this also when the element has none.
    for (let i = 0; i < min; i += 1) after = this.fork(this.#element(element, after));
    return after;
  }
}

const isWordAt = (text: string, at: number) =>
  at >= 0 && at < text.length && includes(wordUnits, text.charCodeAt(at));

/** The ways into the states, each list in one array, because reading a text is a tight loop. */
interface Ways {
  classes: Interval[][];
  conditions: Condition[];
  /** The ways into state `s` are those from `freeStart[s]` up to `freeStart[s + 1]`. */
  freeStart: Int32Array;
  freeFrom: Int32Array;
  /** -1 for a way without a condition. */
  freeCondition: Int32Array;
  overStart: Int32Array;
  overFrom: Int32Array;
  overUnits: Int32Array;
}

function waysOf({ incoming, classes, conditions }: Builder): Ways {
  const startsOf = (lengths: number[]) => {
    const starts = new Int32Array(lengths.length + 1);
    for (const [i, length] of lengths.entries()) starts[i + 1] = (starts[i] ?? 0) + length;
    return starts;
  };
  const free = incoming.flatMap((into) => into.free);
  const over = incoming.flatMap((into) => into.over);
  return {
    classes,
    conditions,
    freeStart: startsOf(incoming.map((into) => into.free.length)),
    freeFrom: Int32Array.from(free, ({ from }) => from),
    freeCondition: Int32Array.from(free, ({ condition }) => condition ?? -1),
    overStart: startsOf(incoming.map((into) => into.over.length)),
    overFrom: Int32Array.from(over, ({ from }) => from),
    overUnits: Int32Array.from(over, ({ units }) => units),
  };
}

/** What is noted while one text is read. Machines share it, because none has a state of another. */
interface Notes {
  /** The states that are alive at a place, and those at the place behind it. */
  alive: Int32Array;
  next: Int32Array;
  /** The place where each state was last alive. */
  aliveAt: Int32Array;
  /** The place where each class was last asked for, and whether it has the code unit there. */
  askedAt: Int32Array;
  answers: Uint8Array;
}

/**
 * Whether the pattern matches from each place of the text. The text is read from its end: a state is
 * alive at a place when the rest of the pattern can be read from there. So one reading answers for
 * every place where a match or a lookahead can start.
 */
function readBackwards(
  ways: Ways,
  { start, accept }: Machine,
  text: string,
  lookaheads: ReadonlyMap<Machine, Uint8Array>,
  notes: Notes,
): Uint8Array {
  const { classes, conditions, freeStart, freeFrom, freeCondition } = ways;
  const { overStart, overFrom, overUnits } = ways;
  const { aliveAt, askedAt, answers } = notes;
  const matches = new Uint8Array(text.length + 1);
  const holds = (condition: Condition, at: number): boolean => {
    if (condition.kind === 'start') return at === 0;
    if (condition.kind === 'end') return at === text.length;
    const found =
      condition.kind === 'word'
        ? isWordAt(text, at - 1) !== isWordAt(text, at)
        : lookaheads.get(condition.machine)?.[at] === 1;
    return found !== condition.negate;
  };

  let { alive, next } = notes;
  let count = 0;
  for (let at = text.length; at >= 0; at -= 1) {
    [alive, next] = [next, alive];
    const behind = count;
    aliveAt[accept] = at;
    alive[0] = accept;
    count = 1;
    // None is alive behind the end of the text.
    const unit = text.charCodeAt(at);
    for (let i = 0; i < behind; i += 1) {
      const state = next[i] as number;
      for (let way = overStart[state] as number; way < (overStart[state + 1] as number); way += 1) {
        const from = overFrom[way] as number;
        if (aliveAt[from] === at) continue;
        const units = overUnits[way] as number;
        if (askedAt[units] !== at) {
          askedAt[units] = at;
          answers[units] = includes(classes[units] ?? [], unit) ? 1 : 0;
        }
        if (answers[units] === 0) continue;
        aliveAt[from] = at;
        alive[count++] = from;
      }
    }
    // The list grows while it is read.
    for (let i = 0; i < count; i += 1) {
      const state = alive[i] as number;
      for (let way = freeStart[state] as number; way < (freeStart[state + 1] as number); way += 1) {
        const from = freeFrom[way] as number;
        if (aliveAt[from] === at) continue;
        const condition = freeCondition[way] as number;
        if (condition >= 0 && !holds(conditions[condition] as Condition, at)) continue;
        aliveAt[from] = at;
        alive[count++] = from;
      }
    }
    if (aliveAt[start] === at) matches[at] = 1;
  }
  return matches;
}

/** Whether something that can occur more than once holds something else that can. */
function repeatsInside(node: AST.Element, isInside = false): boolean {
  if (node.type === 'Quantifier') {
    const repeats = node.max > 1;
    return (repeats && isInside) || repeatsInside(node.element, isInside || repeats);
  }
  return (
    'alternatives' in node &&
    node.alternatives.some(({ elements }) => elements.some((each) => repeatsInside(each, isInside)))
  );
}

/**
 * A matcher for the source of a regular expression without flags, which may match anywhere in the
 * text. `undefined` when it is not valid or is refused. `isFromGlob` is for what `picomatch` made: it
 * may nest repetitions, and it is longer than the glob, so only its size is limited.
 */
export function compileRegExp(
  source: string,
  { isFromGlob = false, budget = newBudget() }: { isFromGlob?: boolean; budget?: Budget } = {},
): PathMatcher | undefined {
  if (isFromGlob ? isTooDeep(source) : isTooLarge(source)) return undefined;
  const builder = new Builder(budget);
  let whole: Machine;
  try {
    const { alternatives } = new RegExpParser({ ecmaVersion: 2025 }).parsePattern(source);
    const nests = alternatives.some(({ elements }) => elements.some((each) => repeatsInside(each)));
    if (nests && !isFromGlob) return undefined;
    whole = builder.machine(alternatives);
  } catch {
    return undefined;
  }
  // An inner lookahead is made, and so read, before the one that holds it.
  const ways = waysOf(builder);
  const inner = builder.conditions.flatMap((each) => (each.kind === 'ahead' ? [each.machine] : []));
  return (text) => {
    const lookaheads = new Map<Machine, Uint8Array>();
    const notes: Notes = {
      alive: new Int32Array(builder.incoming.length),
      next: new Int32Array(builder.incoming.length),
      aliveAt: new Int32Array(builder.incoming.length).fill(-1),
      askedAt: new Int32Array(builder.classes.length).fill(-1),
      answers: new Uint8Array(builder.classes.length),
    };
    for (const machine of inner) {
      lookaheads.set(machine, readBackwards(ways, machine, text, lookaheads, notes));
    }
    return readBackwards(ways, whole, text, lookaheads, notes).includes(1);
  };
}
