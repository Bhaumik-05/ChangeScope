import type { Entity, Limitation } from '@cs/contracts';
import type ts from 'typescript';
import type { Resolver, ResolverInput, ResolverOutput } from '../pipelines/stages.ts';
import { callClassifier } from './calls.ts';
import { readConfigs } from './config.ts';
import { fileTrace } from './file-trace.ts';
import { follower, type Value } from './follow.ts';
import { entityJoin, rangesOf } from './join.ts';
import { moduleResolver } from './modules.ts';
import { placeOwners } from './owner.ts';
import { packageFollower } from './packages.ts';
import { createSources, nestedTooDeeply } from './program.ts';
import { staticReader } from './static.ts';
import { declaredAlike } from './syntax.ts';
import type { ScriptInput } from './types.ts';

const scriptGrammars = new Set(['javascript', 'typescript', 'tsx']);

/** The files that each file reaches through its imports, itself included. */
function reachable(imports: ReadonlyMap<string, ReadonlySet<string>>) {
  const found = new Map<string, Set<string>>();
  return (from: string): ReadonlySet<string> => {
    const held = found.get(from);
    if (held) return held;
    const seen = new Set([from]);
    // A set also visits what is added to it while it is walked, so cycles end.
    for (const path of seen) for (const next of imports.get(path) ?? []) seen.add(next);
    found.set(from, seen);
    return seen;
  };
}

/** What the resolvers of scripts share for one revision: one compiler program, and what reads it. */
export type ScriptContext = ReturnType<typeof scriptContext>;

/**
 * Builds the compiler program of one revision without the files in `dropped`, and adds to it each
 * file that overflows the stack in `attempt`. Then nothing made with this context is to be used.
 */
export function scriptContext(
  { files: tree, parsable, configs, parsed }: ScriptInput,
  dropped: Set<string>,
) {
  const written = new Map(
    parsable.map((file) => [file.path, file.text.replace(/^\uFEFF/, '')] as const),
  );
  const limitations: Limitation[] = [];
  const files = parsed.files
    .filter((file) => scriptGrammars.has(file.grammar))
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .filter(({ path }) => {
      if (!dropped.has(path) && !nestedTooDeeply(path, written.get(path) ?? '')) return true;
      limitations.push({
        code: 'PARSE_ERROR',
        message: 'The file is nested too deeply to be analyzed.',
        path,
      });
      return false;
    });
  const scripts = new Set(files.map((file) => file.path));
  // In the order of `files`: what the compiler makes of a clashing global depends on it.
  const texts = new Map(files.map(({ path }) => [path, written.get(path) ?? '']));

  // A script that F03 gave no entities, or that is too deep, is still a target of imports.
  const blocked = new Map<string, 'skipped-target' | 'no-entity'>();
  for (const file of parsable) {
    if (/^(js|jsx|ts|tsx)$/.test(file.fileType) && !scripts.has(file.path)) {
      blocked.set(file.path, 'no-entity');
    }
  }
  for (const file of tree) {
    if (file.skipReason !== undefined) blocked.set(file.path, 'skipped-target');
  }
  const read = readConfigs(configs);
  const moduleOf = moduleResolver({
    scripts,
    files: new Set(tree.map((file) => file.path)),
    blocked,
    configs: read,
  });
  const listing = read.manifests
    .filter((manifest) => manifest.hasDependencies)
    .sort((a, b) => b.folder.length - a.folder.length);
  /** What the nearest `package.json` above a file that has dependency fields lists. */
  const dependenciesOf = (path: string) =>
    listing.find(({ folder }) => folder === '.' || path.startsWith(`${folder}/`))?.dependencies;
  /** The script file that a specifier names, or nothing. */
  const scriptOf = (from: string, specifier: string) => {
    const module = moduleOf(from, specifier);
    return module.kind === 'script' ? module.path : undefined;
  };
  const sources = createSources(texts, scriptOf);
  const entityOf = entityJoin(sources, files);
  const rangeOf = rangesOf();

  const entitiesOf = new Map<string, Entity[]>();
  for (const entity of parsed.entities) {
    const held = entitiesOf.get(entity.path);
    if (held) held.push(entity);
    else entitiesOf.set(entity.path, [entity]);
  }
  const byId = new Map(parsed.entities.map((entity) => [entity.id, entity]));
  const fileEntity = (path: string) => entitiesOf.get(path)?.find((e) => e.kind === 'file');

  const imports = new Map<string, Set<string>>();
  for (const file of files) {
    const targets = file.imports.flatMap(({ specifier }) =>
      specifier === undefined ? [] : (scriptOf(file.path, specifier) ?? []),
    );
    imports.set(file.path, new Set(targets));
  }
  const reaches = reachable(imports);

  const tests = new Set(tree.filter((file) => file.role === 'test').map((file) => file.path));
  const trace = fileTrace();
  const following = {
    ...sources,
    isTest: (path: string) => tests.has(path),
    trace,
    resolve: (from: string, specifier: string) => {
      const path = scriptOf(from, specifier);
      if (path !== undefined) trace.note([path]);
      return path;
    },
    isExternal: (from: string, specifier: string) => moduleOf(from, specifier).kind === 'external',
  };
  const follow = follower(following);
  const packageMember = packageFollower(following, follow);
  const staticText = staticReader(following, follow);

  /**
   * The entities of a value, when the file has a path of imports to it: several only for one that
   * is defined more than once.
   */
  function targetsOf(value: Value, from: string): string[] {
    if ('module' in value) return [];
    const path = sources.pathOf(value.node.getSourceFile());
    if (path === undefined || !reaches(from).has(path)) return [];
    return entitiesAt(value);
  }

  function entitiesAt(value: Value): string[] {
    if ('module' in value) return [];
    const own = ownEntities(value);
    if (own.length > 0) return own;
    return value.readFrom?.map(ownEntities).find((ids) => ids.length > 0) ?? [];
  }

  function ownEntities(value: Value): string[] {
    if ('module' in value) return [];
    for (const place of [...(value.at ?? []), value.node]) {
      // Of overloads only one has an entity.
      const targets = new Set(declaredAlike(place).flatMap((each) => entityOf(each) ?? []));
      if (targets.size > 0) return [...targets];
    }
    return [];
  }

  /**
   * The entities that `owner.name` can be, when the value of `owner` can be of several types that
   * have the member; nothing when it can be of only one. A member can have no entity of its own.
   */
  function eitherOf(owner: ts.Expression, name: string, from: string): string[] | undefined {
    const values = follow.choices(owner, name);
    const found = [...new Set(values.flatMap((value) => targetsOf(value, from)))];
    return values.length > 1 && found.length > 0 ? found : undefined;
  }

  /** Whether a member of a value can be one of several things. */
  function isEither(value: Value, name: string): boolean {
    // Of a declaration or value, only what is added to `module.exports` can be several things.
    if ('node' in value && value.assignedIn === undefined) return false;
    const found = follow.step(value, name);
    return found !== 'opaque' && !!found.conflict;
  }

  /** Runs what is done for one file, and notes the file when it overflows the stack. */
  let overflowed = false;
  function attempt(path: string, run: () => void) {
    try {
      run();
    } catch (error) {
      // After an overflow the compiler can fail in other ways too.
      if (!(error instanceof RangeError) && !overflowed) throw error;
      overflowed = true;
      dropped.add(path);
    }
  }

  const classify = callClassifier({
    ...sources,
    resolve: scriptOf,
    moduleOf,
    named: (name) => follow.named(name, false),
    evaluate: follow.evaluate,
    opened: follow.opened,
    loadedLater: follow.loadedLater,
    isEither,
    leadsOut: follow.leadsOut,
    targetsOf,
    eitherOf,
    entities: parsed.entities,
  });

  return {
    files,
    sources,
    follow,
    trace,
    packageMember,
    staticText,
    dependenciesOf,
    moduleOf,
    scriptOf,
    tests,
    reaches,
    entityOf,
    rangeOf,
    entitiesOf,
    byId,
    fileEntity,
    targetsOf,
    entitiesAt,
    ownEntities,
    eitherOf,
    isEither,
    classify,
    owners: placeOwners(),
    attempt,
    limitations: [...read.limitations, ...limitations],
  };
}

/** One resolver of scripts. It does its work for each file in `attempt` of the context. */
export type ScriptStep = (context: ScriptContext, input: ResolverInput) => ResolverOutput;

const scriptInput = ({ snapshot, parse }: ResolverInput): ScriptInput => ({
  commitSha: snapshot.commitSha,
  files: snapshot.files,
  parsable: snapshot.parsable,
  packages: snapshot.packages,
  configs: snapshot.configFiles,
  parsed: parse,
});

/**
 * The resolvers that share one context, for one run. When a file overflows the stack in one of
 * them, all run again without it, in a new context: a compiler that overflowed can give wrong
 * types, and half of the links of a file are worse than none. F04, the first, reports the file.
 */
export function scriptResolvers(steps: readonly ScriptStep[]): Resolver[] {
  const dropped = new Set<string>();
  let held: ScriptContext | undefined;
  return steps.map((step, i) => (input) => {
    const context = held ?? scriptContext(scriptInput(input), dropped);
    const before = dropped.size;
    const output = step(context, input);
    const runAgain = dropped.size > before;
    // The program is large, so it is let go as soon as nothing needs it.
    held = runAgain || i === steps.length - 1 ? undefined : context;
    return runAgain ? { ...output, runAgain } : output;
  });
}
