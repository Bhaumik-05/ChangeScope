import type { Entity, RepositoryIndex } from '@cs/contracts';
import { type ParseFile, parseSources } from '../../src/index.ts';
import { loadParsers } from '../../src/parse/grammars.ts';
import { runIndexing } from '../../src/pipelines/run-indexing.ts';
import { scriptResolvers } from '../../src/resolve/context.ts';
import { linkExpress } from '../../src/resolve/express/link-express.ts';
import { linkMongo } from '../../src/resolve/mongo/link-mongo.ts';
import { linkScripts } from '../../src/resolve/resolve-scripts.ts';
import { commitSha, covered, sourceFile } from './helpers.ts';

/** The `package.json` of the samples: a package counts only when it is listed. */
export const manifest = JSON.stringify({
  dependencies: { express: '5', joi: '17', mongoose: '8', react: '19' },
});

/**
 * Runs all resolvers of scripts on these files, as an index does. Entities are written as
 * `kind name`, links as `source TYPE target rule status @ line:text`.
 */
export async function indexed(
  files: ParseFile[],
  {
    configs = { 'package.json': manifest },
    tests = [],
    folders = ['.'],
  }: { configs?: Record<string, string>; tests?: string[]; folders?: string[] } = {},
) {
  const parsers = await loadParsers();
  const index: RepositoryIndex = await runIndexing(
    {
      snapshot: () => ({
        commitSha,
        files: [...files.map((f) => f.path), ...Object.keys(configs)].map((path) => ({
          ...sourceFile(path),
          role: tests.includes(path) ? 'test' : 'source',
        })),
        parsable: files,
        packages: folders.map((folder) => ({ folder, layer: 'unclassified' as const })),
        testFiles: [],
        configFiles: Object.entries(configs).map(([path, text]) => ({ path, text })),
        limitations: [],
      }),
      parse: ({ packages, parsable }) => parseSources({ commitSha, packages, files: parsable }),
      resolvers: scriptResolvers([linkScripts, linkExpress(parsers), linkMongo(parsers)]),
    },
    { repositoryPath: 'r', ref: 'main' },
  );
  const byId = new Map(index.entities.map((e) => [e.id, e]));
  const key = (id: string) => byId.get(id)?.key.replace(/^\.\|/, '') ?? `missing ${id}`;
  const textOf = (id: string) => files.find((f) => f.path === byId.get(id)?.path)?.text ?? '';
  const ofKind = (...kinds: Entity['kind'][]) =>
    index.entities.filter((e) => kinds.includes(e.kind));
  return {
    index,
    ofKind,
    /** The entities of these kinds, as `path|kind|name`. */
    keys: (...kinds: Entity['kind'][]) => ofKind(...kinds).map((e) => key(e.id)),
    links: index.dependencies
      .filter((d) => d.type !== 'IMPORTS')
      .map((d) => {
        const at = d.evidence.map((range) => covered(textOf(d.sourceId), range)).join(', ');
        return `${key(d.sourceId)} ${d.type} ${key(d.targetId)} ${d.rule} ${d.status} @ ${at}`;
      }),
    unresolved: index.unresolvedReferences.map((u) =>
      [
        `${u.reason} ${key(u.sourceId)} @ ${covered(textOf(u.sourceId), u.range)}`,
        ...u.candidateTargetIds.map(key),
      ].join(' | '),
    ),
  };
}
