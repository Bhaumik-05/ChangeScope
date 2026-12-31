import { ChangeScopeError } from '@cs/contracts';
import { INVALID_STAGE_OUTPUT } from './stages.ts';

type Checked<T> =
  | { success: true; data: T }
  | { success: false; error: { issues: readonly { path: readonly PropertyKey[] }[] } };

/**
 * What was assembled, after `safeParse` of its contract. Parsing also puts the keys of every object
 * in schema order, so the JSON bytes do not depend on how a stage built its objects. The message of
 * a failure names the places, not the data.
 */
export function checkOutput<T>(name: 'index' | 'report', checked: Checked<T>): T {
  if (checked.success) return checked.data;
  const places = [...new Set(checked.error.issues.map((i) => i.path.join('.')))].slice(0, 5);
  throw new ChangeScopeError(
    INVALID_STAGE_OUTPUT,
    `The assembled ${name} does not match the schema at: ${places.join(', ')}.`,
  );
}
