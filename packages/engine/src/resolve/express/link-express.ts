import {
  type Dependency,
  type Limitation,
  type Range,
  shorten,
  type UnresolvedReference,
} from '@cs/contracts';
import type ts from 'typescript';
import { enclosingEntity } from '../../parse/enclosing.ts';
import type { Parsers } from '../../parse/grammars.ts';
import type { Addition } from '../../parse/types.ts';
import type { Edits, UseOfLink } from '../../pipelines/stages.ts';
import type { ScriptStep } from '../context.ts';
import { fileReader, type ReadAgain } from '../read-again.ts';
import { unwrap } from '../syntax.ts';
import { type RouteCall, routeCollector } from './routes.ts';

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
    const { files, sources, tests, byId, entitiesOf, rangeOf, attempt } = context;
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
    /** The endpoints of each route call, by where its handler is written. */
    const handledAt = new Map<string, string[]>();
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
        for (const { call, from } of routes) {
          const handler = call.arguments.at(-1);
          const ids = endpoints.get(at(path, { ...rangeOf(call), ...startOf(from) }));
          if (handler && ids) handledAt.set(at(path, rangeOf(unwrap(handler))), ids);
        }
      });
    }

    const dependencies: Dependency[] = [];
    const evidence: UseOfLink[] = [];
    for (const link of links) {
      const { sourceId, targetId, type } = link;
      const source = byId.get(sourceId);
      if (!source || type !== 'REFERENCES') continue;
      for (const range of link.evidence) {
        // F04 has proven what the argument leads to: its link gets a type of its own.
        const endpoints = handledAt.get(at(source.path, range));
        if (!endpoints) continue;
        evidence.push({ sourceId, targetId, type, range });
        for (const endpoint of endpoints) {
          dependencies.push({
            sourceId: endpoint,
            targetId,
            type: 'HANDLED_BY',
            status: 'resolved',
            rule: 'handler',
            evidence: [range],
          });
        }
      }
    }

    const unresolvedReferences = [...collector.computed].flatMap((node): UnresolvedReference[] => {
      const path = pathOf(node);
      const range = rangeOf(node);
      const { startLine: line, startColumn: column } = range;
      const source = enclosingEntity(entitiesOf.get(path) ?? [], path, { line, column });
      if (!source) return [];
      const expression = shorten(node.getText());
      const reason = 'computed-route-path';
      return [{ sourceId: source.id, expression, reason, range, candidateTargetIds: [] }];
    });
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
      unresolvedReferences: [],
      files: read.map(({ file }) => file),
    };
    return {
      entities: read.flatMap(({ added }) => added),
      dependencies,
      unresolvedReferences,
      externalCallCount: 0,
      limitations,
      edits,
    };
  };
