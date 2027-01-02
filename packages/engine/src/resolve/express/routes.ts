import type { Dependency } from '@cs/contracts';
import ts from 'typescript';
import { bindingFollower } from '../bindings.ts';
import type { ScriptContext } from '../context.ts';
import { unwrap } from '../syntax.ts';
import {
  isChaining,
  loadsModule,
  methodCall,
  methods,
  type Router,
  routerFollower,
} from './routers.ts';

/** A call such as `router.post('/', createOrder)`. */
export interface RouteCall {
  call: ts.CallExpression;
  /** Where it starts: in a chain, at the name of its method. */
  from: ts.Node;
  on: readonly Router[];
  httpMethod: string;
  /** The paths that can be read. */
  paths: readonly string[];
  /** Whether its first argument is the path. In a `route()` chain it has none. */
  hasPath: boolean;
  /** The calls of `all` before it in a `route()` chain, which give it middleware. */
  before: readonly ts.CallExpression[];
}

/** A router that `use` puts in an application or in another router. */
interface Mount {
  into: Router;
  /** Missing when it cannot be read. */
  path?: string;
}

/** Paths written one after the other. Repeated slashes count as one, and one at the end as none. */
const joined = (...paths: string[]) => `/${paths.join('/').split('/').filter(Boolean).join('/')}`;

/** Whether a call stands in a chain: on what another such call gives, or with one on it. */
function isChained(call: ts.CallExpression, object: ts.Expression): boolean {
  if (isChaining(object) || methodCall(object)?.name.text === 'route') return true;
  const outer = call.parent.parent;
  return methodCall(outer)?.object === call && isChaining(outer);
}

/** Collects the route calls and the mounts of a revision, and gives the full paths they make. */
export function routeCollector(context: ScriptContext, links: readonly Dependency[]) {
  const { staticText, packageMember, follow } = context;
  const { routersOf, functionOf } = routerFollower(context, links);
  const stepFrom = bindingFollower(context);
  const routes: RouteCall[] = [];
  const mounts = new Map<Router, Mount[]>();
  /** The paths that cannot be read, each once. */
  const computed = new Set<ts.Expression>();

  /** What a list that an expression leads to holds, lists inside it included. */
  function listed(expression: ts.Expression, depth = 0): ts.Expression[] | undefined {
    let written: ts.Expression | undefined = unwrap(expression);
    for (let steps = depth; written && steps < 10; steps += 1) {
      if (ts.isArrayLiteralExpression(written)) {
        return written.elements.flatMap((each) => {
          const element = ts.isSpreadElement(each) ? each.expression : each;
          return listed(element, steps + 1) ?? [element];
        });
      }
      written = stepFrom(written)?.next;
    }
    return undefined;
  }

  /** The paths that an argument gives; those that cannot be read are noted. */
  function pathsOf(argument: ts.Expression): string[] {
    return (listed(argument) ?? [argument]).flatMap((each) => {
      const path = staticText(each);
      if (path === undefined) computed.add(unwrap(each));
      return path ?? [];
    });
  }

  /** Whether an argument of `use` is known to be no path: a router, a function or a library value. */
  function isHandler(argument: ts.Expression): boolean {
    let written: ts.Expression | undefined = unwrap(argument);
    if (ts.isNewExpression(written)) return true;
    if (ts.isCallExpression(written) && !loadsModule(written)) return true;
    if (routersOf(written).length > 0) return true;
    for (let steps = 0; written && steps < 10; steps += 1) {
      if (packageMember(written) || functionOf(written)) return true;
      if (ts.isNewExpression(written)) return true;
      if (ts.isCallExpression(written) && !loadsModule(written)) {
        // In a constant it can be a path: `const prefix = config.get('prefix')`.
        if (packageMember(written.expression)) return true;
        const given = functionOf(written.expression)?.body;
        return !!given && returnsFunction(given);
      }
      const value = follow.evaluate(written);
      if (value && 'node' in value && ts.isClassLike(value.node)) return true;
      written = stepFrom(written)?.next;
    }
    return false;
  }

  function readUse(into: readonly Router[], given: readonly ts.Expression[]) {
    const [first, ...rest] = given;
    if (!first) return;
    const before = listed(first) ?? [first];
    const isPath = before.some((each) => staticText(each) !== undefined);
    const hasPath = isPath || (rest.length > 0 && !before.every(isHandler));
    const paths: (string | undefined)[] = hasPath ? pathsOf(first) : [''];
    if (hasPath && paths.length < before.length) paths.push(undefined);
    for (const argument of hasPath ? rest : given) {
      for (const router of (listed(argument) ?? [argument]).flatMap(routersOf)) {
        for (const each of into) {
          // A router that is mounted in itself is followed once.
          if (each === router) continue;
          const held = mounts.get(router) ?? [];
          mounts.set(router, held);
          for (const path of paths) held.push({ into: each, ...(path !== undefined && { path }) });
        }
      }
    }
  }

  /** What `x.route(path)` is called on and with, below the calls that are chained on it. */
  function routeBelow(expression: ts.Expression) {
    let base = expression;
    const before: ts.CallExpression[] = [];
    for (let on = methodCall(base); on; on = methodCall(base)) {
      if (on.name.text === 'route') {
        const [path] = (base as ts.CallExpression).arguments;
        const routers = path ? routersOf(on.object) : [];
        return path && routers.length > 0 ? { on: routers, path, before } : undefined;
      }
      if (!methods.has(on.name.text)) return undefined;
      if (on.name.text === 'all') before.unshift(base as ts.CallExpression);
      base = on.object;
    }
    return undefined;
  }

  function readRoute(call: ts.CallExpression, object: ts.Expression, name: ts.Identifier) {
    const [first, second] = call.arguments;
    const route = routeBelow(object);
    const on = route ? route.on : first && second ? routersOf(object) : [];
    // `app.get('name')` reads a setting.
    const path = route ? first && route.path : first;
    if (!path || on.length === 0) return;
    const outer = methodCall(call.parent.parent);
    const isFollowed = outer?.object === call && methods.has(outer.name.text);
    // It gives middleware for the methods after it.
    if (route && name.text === 'all' && isFollowed) return;
    const from = isChained(call, object) ? name : call;
    routes.push({
      call,
      from,
      on,
      httpMethod: name.text.toUpperCase(),
      paths: pathsOf(path),
      hasPath: !route,
      before: route?.before ?? [],
    });
  }

  /** The paths that lead from an application down to a router. */
  function prefixesOf(router: Router, below: ReadonlySet<Router> = new Set()): string[] {
    const held = mounts.get(router);
    if (!held) return router.isApplication ? [''] : [];
    if (below.has(router)) return [];
    const inside = new Set([...below, router]);
    const found = held.flatMap(({ into, path }) =>
      path === undefined ? [] : prefixesOf(into, inside).map((prefix) => joined(prefix, path)),
    );
    return [...new Set(found)];
  }

  /** Whether an application is found to mount a router, also with a path that cannot be read. */
  function isMounted(router: Router): boolean {
    const above = new Set([router]);
    for (const each of above) {
      const held = mounts.get(each);
      if (!held && each.isApplication) return true;
      for (const { into } of held ?? []) above.add(into);
    }
    return false;
  }

  return {
    routes: routes as readonly RouteCall[],
    computed: computed as ReadonlySet<ts.Expression>,

    /** Reads the calls that are written in a file. */
    read(file: ts.SourceFile): void {
      // A list, not recursion, which a deeply nested file would overflow.
      const pending: ts.Node[] = [file];
      for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
        ts.forEachChild(node, (child) => {
          pending.push(child);
        });
        const called = methodCall(node);
        if (!called || !ts.isCallExpression(node)) continue;
        const { object, name } = called;
        if (methods.has(name.text)) readRoute(node, object, name);
        else if (name.text === 'use') readUse(routersOf(object), node.arguments);
      }
    },

    /** The full paths that lead from an application to a route call, each once and sorted. */
    fullPathsOf({ on, paths }: RouteCall): string[] {
      const prefixes = on.flatMap((router) => prefixesOf(router));
      const found = prefixes.flatMap((prefix) => paths.map((path) => joined(prefix, path)));
      return [...new Set(found)].sort();
    },

    /** The routers with route calls that no application is found to mount, with their number. */
    notMounted(): { router: Router; routeCalls: number }[] {
      const counts = new Map<Router, number>();
      for (const { on } of routes) {
        for (const router of on) counts.set(router, (counts.get(router) ?? 0) + 1);
      }
      return [...counts].flatMap(([router, routeCalls]) =>
        isMounted(router) ? [] : [{ router, routeCalls }],
      );
    },
  };
}

/** Whether what a function gives back is written there as a function. */
function returnsFunction(body: ts.Node): boolean {
  const last = ts.isBlock(body) ? body.statements.at(-1) : undefined;
  const given = last && ts.isReturnStatement(last) ? last.expression : body;
  return !!given && ts.isExpression(given) && ts.isFunctionLike(unwrap(given));
}
