import type { ChangedEntity } from '@cs/contracts';
import { selectorTexts } from '../parse/css.ts';
import { loadParsers, type Parsers } from '../parse/grammars.ts';
import { textReader } from '../parse/positions.ts';
import { withTree } from '../parse/with-tree.ts';
import type { IndexedRevision } from '../pipelines/stages.ts';
import type { ChangeEvidence, ChangeInput } from './types.ts';

/** Reads the text of an entity of one revision by its ID. */
function evidenceReader(
  { index, texts }: IndexedRevision,
  parsers: Parsers,
): (id: string) => string {
  const entities = new Map(index.entities.map((entity) => [entity.id, entity]));
  const readers = new Map<string, ReturnType<typeof textReader>>();
  const stylesheets = new Map<string, Map<string, string>>();
  return (id) => {
    const entity = entities.get(id);
    const text = entity && texts.get(entity.path);
    // A package is a folder, so it has no text.
    if (entity === undefined || text === undefined) return '';
    const { path, kind, qualifiedName, range } = entity;
    if (kind === 'selector') {
      // Its range covers only the first rule that mentions it.
      const rules =
        stylesheets.get(path) ??
        withTree({ path, text }, 'css', parsers, (root) =>
          selectorTexts(root, text.replace(/^\uFEFF/, '')),
        );
      stylesheets.set(path, rules);
      return rules.get(qualifiedName) ?? '';
    }
    const read = readers.get(path) ?? textReader(text);
    readers.set(path, read);
    return read(range);
  };
}

/**
 * The source text of each changed entity in base and in head, in the order of `changedEntities`
 * (FR-19). It is for the later stages of the same run and never reaches an index or a report.
 */
export async function pairedEvidence(
  { base, head }: Pick<ChangeInput, 'base' | 'head'>,
  changedEntities: readonly ChangedEntity[],
): Promise<ChangeEvidence[]> {
  const parsers = await loadParsers();
  const inBase = evidenceReader(base, parsers);
  const inHead = evidenceReader(head, parsers);
  return changedEntities.map(({ baseId, headId }) => ({
    ...(baseId !== undefined && { baseId, base: inBase(baseId) }),
    ...(headId !== undefined && { headId, head: inHead(headId) }),
  }));
}
