import { z } from 'zod';
import { RangeSchema } from './position.ts';

/** The one error type: a stable `code` and a message. */
export class ChangeScopeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ChangeScopeError';
    this.code = code;
  }
}

/** Something the analysis could not do, with an optional place (NFR-06). */
export const LimitationSchema = z.strictObject({
  code: z.string().min(1),
  message: z.string(),
  path: z.string().optional(),
  range: RangeSchema.optional(),
});
export type Limitation = z.infer<typeof LimitationSchema>;
