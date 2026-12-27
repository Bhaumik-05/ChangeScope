# F05 — Follow-ups

Found by verification on 2026-12-27 and left as they are. No review agents were run, by the
developer's decision. None is a failure of an F05 acceptance criterion: F05 assembles the links it
is given.

## Missing links (F04 and F11)

- **A Redux Toolkit reducer is not linked to its slice.** `export default slice.reducer`, where
  `slice = createSlice(…)`, then `import cart from './slice'` and
  `configureStore({ reducer: { cart } })` gives only `store.js IMPORTS slice.js`. There is no
  unresolved reference either. A change inside `slice` does not reach the store, because impact
  follows `IMPORTS` only for changes outside any named entity (SRS §3.3). Reproduced with two files.
  Belongs to F04; the cause was not looked into.
- **A Mongoose model exported directly has no entity.** With
  `module.exports = mongoose.model('Order', schema)`, a use such as `Order.find()` is `no-entity`,
  so only the file-level `IMPORTS` link remains. Already recorded in the F04 spec, which says F11
  must cover this form.

## Small things

- `CLAUDE.md`, "Layout", says "F05 up to T9". T10 and T11 are done too.
- `pnpm check` prints one lint warning, `noTemplateCurlyInString` in
  `packages/engine/test/parse/round2.test.ts:129`. It is F03's test.
- AC16 to AC18 call `main()` in process. The `pnpm --silent runner` wiring is tested separately in
  `apps/runner/test/index.test.ts`, and was run by hand on `mern-orders` for this verification.

## Not measured

- Memory use, against the 6 GB limit of SRS §5.1.
- A real MERN repository. The sizes below are from generated apps with repeated, simple files.

| Files | `runner index`, seconds |
| --- | --- |
| 1,002 | 4 |
| 3,002 | 8 |
| 9,002 | 17 |

On the 9,002-file index (21,602 entities, 19,800 links) `buildGraph` took 224 ms.
