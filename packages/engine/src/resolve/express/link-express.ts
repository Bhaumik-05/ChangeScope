import type { Dependency, Range } from '@cs/contracts';
import type { Parsers } from '../../parse/grammars.ts';
import type { Addition } from '../../parse/types.ts';
import type { Edits, UseOfLink } from '../../pipelines/stages.ts';
import type { ScriptStep } from '../context.ts';
import { fileReader, type ReadAgain } from '../read-again.ts';
import { unwrap } from '../syntax.ts';
import { type RouteCall, routeCollector } from './routes.ts';

/** What F03 is to make of a route call: an endpoint for each full path that leads to it. */
function additionsOf({ call, httpMethod }: RouteCall, paths: readonly string[]): Addition[] {
  return paths.map((pathTemplate) => ({
    kind: 'endpoint',
    name: `${httpMethod} ${pathTemplate}`,
    qualifiedName: `${httpMethod} ${pathTemplate}`,
    exported: false,
    start: call.getStart(),
    end: call.getEnd(),
    details: { type: 'endpoint', httpMethod, pathTemplate },
  }));
}

/** The Express endpoints of one revision, and their links (FR-12). */
export const linkExpress =
  (parsers: Parsers): ScriptStep =>
  (context, input) => {
    const { files, sources, tests, byId, rangeOf, attempt } = context;
    const at = (path: string, range: Range) => `${path} ${JSON.stringify(range)}`;

    const collector = routeCollector(context);
    const scripts = files.filter(({ path }) => !tests.has(path));
    const textOf = (path: string) => sources.sourceFile(path)?.text ?? '';
    const hasExpress = scripts.some(({ path }) => textOf(path).includes('express'));
    for (const { path } of hasExpress ? scripts : []) {
      attempt(path, () => {
        const file = sources.sourceFile(path);
        if (file) collector.read(file);
      });
    }

    const routesIn = new Map<string, RouteCall[]>();
    for (const route of collector.routes) {
      const path = sources.pathOf(route.call.getSourceFile()) ?? '';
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
        for (const { entityId, range } of again.file.names) {
          const place = at(path, range);
          endpoints.set(place, [...(endpoints.get(place) ?? []), entityId]);
        }
        for (const { call } of routes) {
          const handler = call.arguments.at(-1);
          const ids = endpoints.get(at(path, rangeOf(call)));
          if (handler && ids) handledAt.set(at(path, rangeOf(unwrap(handler))), ids);
        }
      });
    }

    const dependencies: Dependency[] = [];
    const evidence: UseOfLink[] = [];
    for (const link of input.earlier.flatMap((output) => output.dependencies)) {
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

    const edits: Edits = {
      entities: read.flatMap(({ replaced }) => replaced),
      evidence,
      unresolvedReferences: [],
      files: read.map(({ file }) => file),
    };
    return {
      entities: read.flatMap(({ added }) => added),
      dependencies,
      unresolvedReferences: [],
      externalCallCount: 0,
      limitations: [],
      edits,
    };
  };
