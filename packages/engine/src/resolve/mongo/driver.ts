import ts from 'typescript';
import { bindingFollower } from '../bindings.ts';
import type { ScriptContext } from '../context.ts';
import { unwrap } from '../syntax.ts';

/** A collection that is named in `x.collection('name')`. */
export interface Collection {
  at: ts.CallExpression;
  name: string;
  /** Whether `x` comes from a `MongoClient` or from `mongoose.connection`. */
  isProven: boolean;
  /** The files that its name, `x` or the collection itself came through. */
  files: ReadonlySet<string>;
}

/** What gives a client or a database, called on a client or a connection. */
const passedOn = new Set(['db', 'connect', 'useDb', 'getClient']);
const packages = new Set(['mongodb', 'mongoose']);
/** The packages of Firestore, whose databases have a method `collection` too. */
const firestore = /^(firebase|firebase-admin|@google-cloud\/firestore)(\/|$)|^@firebase\//;

/** Finds the collections of the native driver (F11 spec, "MongoDB: entities" and "links"). */
export function driverCollections(context: ScriptContext) {
  const { sources, follow, packageMember, staticText, dependenciesOf, trace } = context;
  const stepFrom = bindingFollower(context);

  /** Where `x` of `x.collection()` comes from: MongoDB, Firestore, or something else. */
  function originOf(expression: ts.Expression): 'mongodb' | 'firestore' | 'unknown' {
    let written = unwrap(expression);
    // What another method gives is not known to be MongoDB, but it is still of Firestore.
    let proven: 'mongodb' | 'unknown' = 'mongodb';
    for (let steps = 0; steps < 10; steps += 1) {
      const made =
        ts.isCallExpression(written) || ts.isNewExpression(written) ? written : undefined;
      const makes = made !== undefined;
      const member = packageMember(made?.expression ?? written);
      const read = member?.names.join('.');
      if (member && firestore.test(member.specifier)) return 'firestore';
      if (member?.specifier === 'mongodb') {
        const gives = ts.isNewExpression(written) ? 'MongoClient' : 'MongoClient.connect';
        return makes && read === gives ? proven : 'unknown';
      }
      if (!makes && member?.specifier === 'mongoose') {
        return read === 'connection' || read === 'connection.db' ? proven : 'unknown';
      }
      if (ts.isCallExpression(written)) {
        const callee = unwrap(written.expression);
        if (!ts.isPropertyAccessExpression(callee)) return 'unknown';
        if (!passedOn.has(callee.name.text)) proven = 'unknown';
        written = unwrap(callee.expression);
        continue;
      }
      const next = makes ? undefined : stepFrom(written)?.next;
      if (!next) return 'unknown';
      written = next;
    }
    return 'unknown';
  }

  const known = new Map<ts.Node, Collection | undefined>();
  /** The collection that a call names; nothing when it is another call. */
  function collectionAt(at: ts.Node): Collection | undefined {
    if (!ts.isCallExpression(at)) return undefined;
    if (!known.has(at)) {
      const { value, files } = trace.during(() => read(at));
      known.set(at, value && { ...value, files });
    }
    return known.get(at);
  }

  function read(at: ts.CallExpression): Omit<Collection, 'files'> | undefined {
    const callee = unwrap(at.expression);
    const [named] = at.arguments;
    if (!named || !ts.isPropertyAccessExpression(callee) || callee.name.text !== 'collection') {
      return undefined;
    }
    const name = staticText(named);
    // A method of the project has nothing to do with the driver.
    if (!name || follow.evaluate(callee)) return undefined;
    const origin = originOf(callee.expression);
    if (origin === 'mongodb') return { at, name, isProven: true };
    const listed = dependenciesOf(sources.pathOf(at.getSourceFile()) ?? '');
    const canBe = origin === 'unknown' && [...packages].some((each) => listed?.has(each));
    return canBe ? { at, name, isProven: false } : undefined;
  }

  return {
    /** The collection that an expression leads to, through constants and members of objects. */
    collectionOf(expression: ts.Expression): Collection | undefined {
      const { value, files } = trace.during(() => {
        let written: ts.Expression | undefined = unwrap(expression);
        for (let steps = 0; written && steps < 10; steps += 1) {
          if (ts.isCallExpression(written)) return collectionAt(written);
          written = stepFrom(written)?.next;
        }
        return undefined;
      });
      return value && { ...value, files: new Set([...files, ...value.files]) };
    },

    /** The collections that a file names with what is proven to be the driver. */
    provenIn(file: ts.SourceFile): Collection[] {
      if (!file.text.includes('collection')) return [];
      const found: Collection[] = [];
      const pending: ts.Node[] = [file];
      for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
        const collection = collectionAt(node);
        if (collection?.isProven) found.push(collection);
        ts.forEachChild(node, (child) => {
          pending.push(child);
        });
      }
      return found;
    },
  };
}
