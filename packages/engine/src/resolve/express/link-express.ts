import {
  type Dependency,
  type Entity,
  type Limitation,
  type Range,
  shorten,
  type UnresolvedReference,
} from '@cs/contracts';
import ts from 'typescript';
import { enclosingEntity } from '../../parse/enclosing.ts';
import type { Parsers } from '../../parse/grammars.ts';
import type { Addition } from '../../parse/types.ts';
import type { Edits, UseOfLink } from '../../pipelines/stages.ts';
import type { ScriptStep } from '../context.ts';
import { nodeFinder } from '../node-finder.ts';
import { fileReader, type ReadAgain } from '../read-again.ts';
import { isRequire } from '../syntax.ts';
import { type Role, rolesIn } from './arguments.ts';
import { type RouteCall, routeCollector } from './routes.ts';

const callables = new Set(['function', 'method', 'component', 'hook']);
const isFunction = (entity: Entity | undefined) => !!entity && callables.has(entity.kind);

/** What F03 is to make of a route call: an endpoint for each full path that leads to it. */
function additionsOf({ call, from, httpMethod }: RouteCall, paths: readonly string[]): Addition[] {
  return paths.map((pathTemplate) => ({
    kind: 'endpoint',
    name: `${httpMethod} ${pathTemplate}`,
    qualifiedName: `${httpMethod} ${pathTemplate}`,
    exported: false,
    start: from.getStart(),
    end: call.getEnd(),
    details: { type: 'endpoint', httpMethod, pathTemplate },
  }));
}

/** The Express endpoints of one revision, and their links (FR-12). */
export const linkExpress =
  (parsers: Parsers): ScriptStep =>
  (context, input) => {
    const { files, sources, tests, byId, entitiesOf, rangeOf, owners, attempt } = context;
    const at = (path: string, range: Range) => `${path} ${JSON.stringify(range)}`;

    const links = input.earlier.flatMap((output) => output.dependencies);
    const collector = routeCollector(context, links);
    const scripts = files.filter(({ path }) => !tests.has(path));
    const textOf = (path: string) => sources.sourceFile(path)?.text ?? '';
    const hasExpress = scripts.some(({ path }) => textOf(path).includes('express'));
    for (const { path } of hasExpress ? scripts : []) {
      attempt(path, () => {
        const file = sources.sourceFile(path);
        if (file) collector.read(file);
      });
    }

    const startOf = (node: ts.Node) => {
      const { startLine, startColumn } = rangeOf(node);
      return { startLine, startColumn };
    };
    const pathOf = (node: ts.Node) => sources.pathOf(node.getSourceFile()) ?? '';

    const routesIn = new Map<string, RouteCall[]>();
    for (const route of collector.routes) {
      const path = pathOf(route.call);
      routesIn.set(path, [...(routesIn.get(path) ?? []), route]);
    }

    const readAgain = fileReader(input, parsers);
    const read: ReadAgain[] = [];
    /** What F04 has proven in the files with routes: the calls, and the other uses. */
    const proven = { calls: new Set<string>(), uses: new Set<string>() };
    for (const { sourceId, type, evidence } of links) {
      const path = byId.get(sourceId)?.path ?? '';
      const places = type === 'CALLS' ? proven.calls : proven.uses;
      if (type === 'IMPORTS' || !routesIn.has(path)) continue;
      for (const range of evidence) places.add(at(path, range));
    }
    /** The role of each place in the arguments of a route call. */
    const roleAt = new Map<string, Role>();
    for (const [path, routes] of routesIn) {
      attempt(path, () => {
        const additions = routes.flatMap((route) =>
          additionsOf(route, collector.fullPathsOf(route)),
        );
        const again = additions.length > 0 && readAgain(path, additions);
        if (!again) return;
        read.push(again);
        const endpoints = new Map<string, string[]>();
        for (const { id, range } of again.added) {
          const place = at(path, range);
          endpoints.set(place, [...(endpoints.get(place) ?? []), id]);
        }
        for (const route of routes) {
          const { call, from, before } = route;
          const ids = endpoints.get(at(path, { ...rangeOf(call), ...startOf(from) }));
          if (!ids) continue;
          for (const each of [...before, call]) {
            // The router or application itself stays a use of what is around the call.
            const { endLine: startLine, endColumn: startColumn } = rangeOf(each.expression);
            owners.add(path, { ...rangeOf(each), startLine, startColumn }, ids);
          }
          const isLinked = (node: ts.Node) =>
            (ts.isCallExpression(node) && !isRequire(node) ? proven.calls : proven.uses).has(
              at(path, rangeOf(node)),
            );
          for (const [node, role] of rolesIn(route, isLinked))
            roleAt.set(at(path, rangeOf(node)), role);
        }
      });
    }

    const dependencies: Dependency[] = [];
    const evidence: UseOfLink[] = [];
    for (const { sourceId, targetId, type, rule, status, evidence: uses } of links) {
      const source = byId.get(sourceId);
      if (!source || type === 'IMPORTS') continue;
      for (const range of uses) {
        const endpoints = owners.of(source, range);
        if (!endpoints) continue;
        evidence.push({ sourceId, targetId, type, range });
        const given = roleAt.get(at(source.path, range));
        const hasRole = given && (!given.functionsOnly || isFunction(byId.get(targetId)));
        const edge = hasRole ? { type: given.type, rule: given.rule } : { type, rule };
        for (const endpoint of endpoints) {
          dependencies.push({ sourceId: endpoint, targetId, ...edge, status, evidence: [range] });
        }
      }
    }

    const computed = [...collector.computed].flatMap((node): UnresolvedReference[] => {
      const path = pathOf(node);
      const range = rangeOf(node);
      const { startLine: line, startColumn: column } = range;
      const source = enclosingEntity(entitiesOf.get(path) ?? [], path, { line, column });
      if (!source) return [];
      const expression = shorten(node.getText());
      const reason = 'computed-route-path';
      return [{ sourceId: source.id, expression, reason, range, candidateTargetIds: [] }];
    });
    const nodeAt = nodeFinder(context);
    const removed: UnresolvedReference[] = [];
    const moved: UnresolvedReference[] = [];
    for (const reference of input.earlier.flatMap((output) => output.unresolvedReferences)) {
      const source = byId.get(reference.sourceId);
      const endpoints = source && owners.of(source, reference.range);
      if (!source || !endpoints) continue;
      attempt(source.path, () => {
        const node = nodeAt(source.path, reference.range);
        // A module that is not found is missing for the file.
        if (!node || isRequire(node)) return;
        removed.push(reference);
        for (const sourceId of endpoints) moved.push({ ...reference, sourceId });
      });
    }

    const limitations = collector.notMounted().map(
      ({ router: { made }, routeCalls }): Limitation => ({
        code: 'ROUTER_NOT_MOUNTED',
        message: `No application is found that mounts this router. Route calls: ${routeCalls}.`,
        path: pathOf(made),
        range: rangeOf(made),
      }),
    );

    const edits: Edits = {
      entities: read.flatMap(({ replaced }) => replaced),
      evidence,
      unresolvedReferences: removed,
      files: read.map(({ file }) => file),
    };
    return {
      entities: read.flatMap(({ added }) => added),
      dependencies,
      unresolvedReferences: [...computed, ...moved],
      externalCallCount: 0,
      limitations,
      edits,
    };
  };
