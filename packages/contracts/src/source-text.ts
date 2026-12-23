import { z } from 'zod';

/** The most UTF-16 code units of source that an index may hold in one fragment. */
export const MAX_FRAGMENT_LENGTH = 200;

/** A fragment copied from source, marked when it was cut. */
export const FragmentSchema = z.strictObject({
  text: z.string().max(MAX_FRAGMENT_LENGTH),
  truncated: z.boolean(),
});
export type Fragment = z.infer<typeof FragmentSchema>;

/** Cuts to 200 code units, or 199 where that would split a surrogate pair. */
export function shorten(text: string): Fragment {
  if (text.length <= MAX_FRAGMENT_LENGTH) return { text, truncated: false };
  let end = MAX_FRAGMENT_LENGTH;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), truncated: true };
}

export interface SignatureParameter {
  name: string;
  type?: string;
  /** Only whether a default exists is kept, never its value. */
  defaultExpression?: string;
}

export interface SignatureParts {
  parameters: readonly SignatureParameter[];
  returnType?: string;
}

/** `(a: T, b = …): R`, with each default written as `= …`. */
export function buildSignature({ parameters, returnType }: SignatureParts): Fragment {
  const list = parameters.map((p) => {
    const typed = p.type === undefined ? p.name : `${p.name}: ${p.type}`;
    return p.defaultExpression === undefined ? typed : `${typed} = …`;
  });
  return shorten(`(${list.join(', ')})${returnType === undefined ? '' : `: ${returnType}`}`);
}
