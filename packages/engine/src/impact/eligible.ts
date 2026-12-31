import type { Entity } from '@cs/contracts';

/** Whether impact follows the links that leave an entity (SRS §3.3): not from a test file. */
export const isEligibleSource = (source: Pick<Entity, 'layer'> | undefined): boolean =>
  source?.layer !== 'test';
