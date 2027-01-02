import ts from 'typescript';
import type { ScriptContext } from '../context.ts';
import { unwrap } from '../syntax.ts';
import { type Router, routerFollower } from './routers.ts';

/** A call such as `router.post('/', createOrder)`. */
export interface RouteCall {
  call: ts.CallExpression;
  on: Router;
  httpMethod: string;
  path: string;
}

/** A router that `use` puts in an application or in another router. */
interface Mount {
  into: Router;
  router: Router;
  path: string;
}

const methods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'all']);

/** Paths written one after the other. Repeated slashes count as one, and one at the end as none. */
const joined = (...paths: string[]) => `/${paths.join('/').split('/').filter(Boolean).join('/')}`;

/** Collects the route calls and the mounts of a revision, and gives the full paths they make. */
export function routeCollector(context: ScriptContext) {
  const { staticText } = context;
  const routerOf = routerFollower(context);
  const routes: RouteCall[] = [];
  const mounts: Mount[] = [];

  function readUse(into: Router, [first, ...rest]: readonly ts.Expression[]) {
    if (!first) return;
    const unmounted = routerOf(first);
    const path = unmounted ? '' : staticText(first);
    if (path === undefined) return;
    const given = [unmounted, ...rest.map(routerOf)];
    for (const router of given) if (router) mounts.push({ into, router, path });
  }

  function readRoute(call: ts.CallExpression, on: Router, method: string) {
    const [first, handler] = call.arguments;
    // `app.get('name')` reads a setting.
    const path = first && handler && staticText(first);
    if (path !== undefined) routes.push({ call, on, httpMethod: method.toUpperCase(), path });
  }

  return {
    routes: routes as readonly RouteCall[],

    /** Reads the calls that are written in a file. */
    read(file: ts.SourceFile): void {
      // A list, not recursion, which a deeply nested file would overflow.
      const pending: ts.Node[] = [file];
      for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
        ts.forEachChild(node, (child) => {
          pending.push(child);
        });
        if (!ts.isCallExpression(node)) continue;
        const callee = unwrap(node.expression);
        if (!ts.isPropertyAccessExpression(callee)) continue;
        const { text } = callee.name;
        if (text !== 'use' && !methods.has(text)) continue;
        const on = routerOf(callee.expression);
        if (!on) continue;
        if (text === 'use') readUse(on, node.arguments);
        else readRoute(node, on, text);
      }
    },

    /** The full paths that lead from an application to a route call, each once and sorted. */
    fullPathsOf({ on, path }: RouteCall): string[] {
      const mountsOf = (router: Router) => mounts.filter((mount) => mount.router === router);
      const isRoot = (router: Router) => router.isApplication && mountsOf(router).length === 0;
      if (isRoot(on)) return [joined(path)];
      const found = mountsOf(on).filter(({ into }) => isRoot(into));
      return [...new Set(found.map((mount) => joined(mount.path, path)))].sort();
    },
  };
}
