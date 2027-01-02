import ts from 'typescript';
import { type Following, type follower, isGlobalName, type Value } from './follow.ts';
import { unwrap } from './syntax.ts';

type Follow = ReturnType<typeof follower>;

/** What an expression can be: a value, something of the environment, or what cannot be read. */
type Alternative = { value: string | number } | 'environment' | 'unknown';

/** The arguments that the parameters of the functions around an expression are given. */
type Given = ReadonlyMap<ts.Node, Written>;
interface Written {
  expression: ts.Expression;
  given: Given;
}

const unknown: readonly Alternative[] = ['unknown'];
const none: Given = new Map();
const maxSteps = 10;
/** A value that is written in more pieces than this is not read: ten steps can hold very many. */
const maxReads = 1000;

const environments = new Set(['process.env', 'import.meta.env']);
const passedOn = new Set(['String', 'encodeURIComponent']);

/** The name that a member is read by, when it is written. */
function keyOf(node: ts.PropertyAccessExpression | ts.ElementAccessExpression): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  const key = node.argumentExpression;
  return ts.isStringLiteralLike(key) ? key.text : undefined;
}

const nameOf = (name: ts.Node | undefined) =>
  name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) ? name.text : undefined;

/** The one expression that a function returns, when its body does nothing else. */
function returned(
  node: ts.Node,
): { body: ts.Expression; of: ts.FunctionLikeDeclaration } | undefined {
  if (!ts.isFunctionLike(node) || !('body' in node) || !node.body) return undefined;
  const of = node as ts.FunctionLikeDeclaration;
  const flags = ts.getCombinedModifierFlags(of) & ts.ModifierFlags.Async;
  if (flags || of.asteriskToken) return undefined;
  const { body } = of;
  if (!body) return undefined;
  if (!ts.isBlock(body)) return { body, of };
  const [only, another] = body.statements;
  return only && !another && ts.isReturnStatement(only) && only.expression
    ? { body: only.expression, of }
    : undefined;
}

/**
 * Reads the text of an expression from the code, without running it (F11 spec, "Static values").
 * Nothing when it cannot be read, or can be several things.
 */
export function staticReader(
  { checker, pathOf }: Pick<Following, 'checker' | 'pathOf'>,
  follow: Follow,
) {
  let reads = 0;

  /** What is declared under a name; `C.run = …` is one more declaration of `C`, and is none here. */
  function declared(name: ts.Identifier): Value | undefined {
    const [only, another] = follow
      .named(name, false)
      .filter((value) => 'module' in value || !ts.isPropertyAccessExpression(value.node));
    return another ? undefined : only;
  }

  function joined(left: readonly Alternative[], right: readonly Alternative[], asText: boolean) {
    return left.flatMap((a) =>
      right.map((b): Alternative => {
        if (typeof a === 'string' || typeof b === 'string') return 'unknown';
        if (asText) return { value: `${a.value}${b.value}` };
        // Of two numbers it is the sum, as in the language.
        return { value: (a.value as number) + (b.value as number) };
      }),
    );
  }

  function read({ expression, given }: Written, steps: number): readonly Alternative[] {
    reads += 1;
    if (steps > maxSteps || reads > maxReads) return unknown;
    const written = unwrap(expression);
    const inside = (each: ts.Expression) => read({ expression: each, given }, steps);

    if (ts.isStringLiteralLike(written)) return [{ value: written.text }];
    if (ts.isNumericLiteral(written)) return [{ value: Number(written.text) }];
    if (ts.isTemplateExpression(written)) {
      let text: readonly Alternative[] = [{ value: written.head.text }];
      for (const span of written.templateSpans) {
        text = joined(
          joined(text, inside(span.expression), true),
          [{ value: span.literal.text }],
          true,
        );
      }
      return text;
    }
    if (ts.isConditionalExpression(written)) {
      return [...inside(written.whenTrue), ...inside(written.whenFalse)];
    }
    if (ts.isBinaryExpression(written)) {
      const { kind } = written.operatorToken;
      if (kind === ts.SyntaxKind.PlusToken)
        return joined(inside(written.left), inside(written.right), false);
      const either =
        kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken;
      return either ? [...inside(written.left), ...inside(written.right)] : unknown;
    }
    if (ts.isIdentifier(written)) {
      const value = declared(written);
      return value ? readValue(value, given, steps + 1) : unknown;
    }
    if (ts.isPropertyAccessExpression(written) || ts.isElementAccessExpression(written)) {
      const key = keyOf(written);
      if (environments.has(unwrap(written.expression).getText())) return ['environment'];
      return key === undefined ? unknown : readMember(written.expression, key, given, steps + 1);
    }
    return ts.isCallExpression(written) ? readCall(written, given, steps) : unknown;
  }

  /** What a declaration holds, or a value is. */
  function readValue(value: Value, given: Given, steps: number): readonly Alternative[] {
    if ('module' in value) return unknown;
    const { node } = value;
    const argument = given.get(node);
    if (argument) return read(argument, steps);
    if (ts.isVariableDeclaration(node)) {
      if (!node.initializer || follow.isSetAgain(node)) return unknown;
      return read({ expression: node.initializer, given }, steps);
    }
    if (ts.isBindingElement(node)) {
      const holder = node.parent.parent;
      const key = nameOf(node.propertyName ?? node.name);
      const plain = !node.initializer && !node.dotDotDotToken && !follow.isSetAgain(node);
      if (!plain || key === undefined || !ts.isVariableDeclaration(holder)) return unknown;
      if (!holder.initializer || !ts.isObjectBindingPattern(node.parent)) return unknown;
      if (environments.has(unwrap(holder.initializer).getText())) return ['environment'];
      return readMember(holder.initializer, key, given, steps);
    }
    if (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) {
      return node.initializer ? read({ expression: node.initializer, given }, steps) : unknown;
    }
    if (ts.isEnumMember(node)) {
      const constant = checker.getConstantValue(node);
      return constant === undefined ? unknown : [{ value: constant }];
    }
    return ts.isExpression(node) ? read({ expression: node, given }, steps) : unknown;
  }

  /** The object, enum or module that an expression stands for, and the declaration that holds it. */
  function holderOf(expression: ts.Expression, steps: number): Value | undefined {
    if (steps > maxSteps) return undefined;
    const written = unwrap(expression);
    if (ts.isObjectLiteralExpression(written)) return { node: written };
    let value: Value | undefined;
    if (ts.isIdentifier(written)) value = declared(written);
    else if (ts.isPropertyAccessExpression(written) || ts.isElementAccessExpression(written)) {
      const key = keyOf(written);
      value = key === undefined ? undefined : memberOf(written.expression, key, steps + 1);
    } else value = follow.evaluate(written);
    if (!value || 'module' in value) return value;
    const { node } = value;
    if (ts.isVariableDeclaration(node)) {
      if (!node.initializer || follow.isSetAgain(node)) return undefined;
      const held = unwrap(node.initializer);
      return ts.isObjectLiteralExpression(held) ? value : holderOf(held, steps + 1);
    }
    return value;
  }

  /** The declaration of a member, when nothing assigns the member. */
  function memberOf(owner: ts.Expression, name: string, steps: number): Value | undefined {
    const holder = holderOf(owner, steps);
    if (!holder) return undefined;
    if ('module' in holder) {
      const found = follow.lookup(holder.module, name, false);
      return found === 'opaque' || found.values.length !== 1 ? undefined : found.values[0];
    }
    const { node } = holder;
    if (ts.isEnumDeclaration(node)) {
      const member = node.members.find((each) => nameOf(each.name) === name);
      return member && { node: member };
    }
    const held =
      ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) ? node.initializer : node;
    const object = held && ts.isExpression(held) && unwrap(held);
    if (!object || !ts.isObjectLiteralExpression(object)) return undefined;
    if (follow.isMemberSet(node, name)) return undefined;
    const last = object.properties.findLast(
      // A spread or a computed name can give the member too.
      (each) => !each.name || ts.isComputedPropertyName(each.name) || nameOf(each.name) === name,
    );
    if (last && ts.isShorthandPropertyAssignment(last)) return declared(last.name);
    return last && ts.isPropertyAssignment(last) && nameOf(last.name) === name
      ? { node: last }
      : undefined;
  }

  function readMember(owner: ts.Expression, name: string, given: Given, steps: number) {
    if (unwrap(owner).kind === ts.SyntaxKind.ThisKeyword) {
      const set = follow.fieldOf(unwrap(owner), name);
      return set ? read({ expression: set, given: none }, steps) : unknown;
    }
    const member = memberOf(owner, name, steps);
    return member ? readValue(member, given, steps) : unknown;
  }

  /** What a function of the project returns for these arguments. */
  function readCall(call: ts.CallExpression, given: Given, steps: number): readonly Alternative[] {
    const callee = unwrap(call.expression);
    const [first] = call.arguments;
    if (ts.isIdentifier(callee) && passedOn.has(callee.text)) {
      const symbol = checker.getSymbolAtLocation(callee);
      if (!symbol || isGlobalName(symbol, callee.getSourceFile(), pathOf)) {
        return first ? read({ expression: first, given }, steps) : unknown;
      }
    }
    const value = ts.isIdentifier(callee) ? declared(callee) : follow.evaluate(callee);
    if (!value || 'module' in value) return unknown;
    const { node } = value;
    const holds = ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node);
    if (ts.isVariableDeclaration(node) && follow.isSetAgain(node)) return unknown;
    const made = holds && node.initializer ? unwrap(node.initializer) : node;
    const result = returned(made);
    if (!result || call.arguments.some(ts.isSpreadElement)) return unknown;
    const inner = new Map(given);
    for (const [i, parameter] of result.of.parameters.entries()) {
      const argument = call.arguments[i];
      inner.delete(parameter);
      if (parameter.dotDotDotToken) continue;
      if (argument) inner.set(parameter, { expression: argument, given });
      else if (parameter.initializer) {
        inner.set(parameter, { expression: parameter.initializer, given: inner });
      }
    }
    return read({ expression: result.body, given: inner }, steps + 1);
  }

  return (expression: ts.Expression): string | undefined => {
    reads = 0;
    const all = read({ expression, given: none }, 0);
    if (all.includes('unknown')) return undefined;
    const texts = new Set(
      all.flatMap((each) => (typeof each === 'string' ? [] : [String(each.value)])),
    );
    const [only] = texts;
    return texts.size === 1 ? only : undefined;
  };
}
