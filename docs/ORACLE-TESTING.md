# Bridge SSR oracle tests

Run `npm run typecheck:oracles` and `npm run test:oracles` after `npm ci`.
The second command runs Vitest through `oracle-gaps`, with seed 281208 and
six authored regression controls. Rstest remains the unit/component runner.

The four oracle files cover immutable snapshot boundaries, preservation of
remote-owned DOM, hydration order, provider cleanup and visible failures;
request-local SSR output, concurrent request cleanup, deployment version guards
and the hydration root lifetime; immutable release selection, effect reconnection,
explicit client-root selection and async HTML buffering. Their laws and limits are documented
at the top of each oracle file.

Exploration reproduced and fixed three failure classes:

- JSON-based React keys rejected snapshots containing BigInt.
- Distinct snapshots with the same JSON representation reused the old container.
- A provider cleanup failure replaced an earlier render failure. Both causes
  now remain in `AggregateError.errors`, ordered as render then cleanup. A single
  thrown value retains its identity, including null and undefined.

Each defect was reproduced before its production fix. The committed authored
mutants restore the old JSON key, reuse one constant key, and restore cleanup
failure precedence. Further controls restore a mutable release manifest,
rehydration of destroyed DOM and an unawaited HTML Promise. The oracle checks
all six. The versioned evidence in
`oracles/evidence/bridge-ssr.json` pins the inputs by normalized SHA-256 hashes;
historical RED logs were local exploratory artifacts, not portable CI evidence.

## CI and the PR coverage comment

`Oracles (Vitest)` runs typechecking and the gap check. It uploads
`oracle-results`, including `report.json`, the raw results, summary and logs.
The required aggregate CI check includes this job. Baseline failures, skipped
tests, provisional/blocked evidence, and missing or surviving original defect
controls fail the job. Open gaps are reported, not silently counted as kills;
there is currently no zero-gap gate.

The existing PR coverage comment adds the oracle test and mutation counts from
that same workflow run. Missing reports are shown as unavailable. Artifacts are
read as bounded JSON data; the privileged comment workflow never executes PR
code. Because it uses the default branch's workflow and script, the new comment
section becomes active after these changes land on the default branch.

`oracle-gaps` disables Vitest coverage internally. These results therefore do not
increase the Rstest/Istanbul percentages. In particular, bridge adapter files
can show zero unit line coverage while their separate oracle laws pass.

## Remaining gaps and limits

The recorded run passes 378 tests and rejects 159 of 163 mutants, with four gaps:

- `BridgeIsland:M5`: omitting the initial snapshot field causes an additional
  internal render before commit. The adopted laws do not bound that render work.
- `BridgeIsland:M13`: decrementing instead of incrementing the revision still
  gives every replacement snapshot a fresh key. The laws do not prescribe key
  direction.
- `ConnectedIsland:M69`: removing optional chaining produces an internally caught
  error when unmount happens before a provider exists. The adopted cancellation
  behavior suppresses its visible effect.
- `renderBridgeSnapshot:M25`: omitting `AggregateError.cause` retains both causes
  in `.errors`. The current implementation sets `.cause` to the cleanup error;
  whether that extra field should be guaranteed remains an open API question.

The first three are allowed implementation alternatives under the adopted laws;
they remain open in the framework report. The fourth needs a contract decision.
The suite is not a claim of zero gaps or complete SSR integration coverage.
Producer dependencies are controlled test doubles; the island oracle uses React
in jsdom. Separate Rstest tests now exercise actual Bridge/React 18 containers,
Router's retained/omitted boundary, buffered React 18 Suspense, React 19 host-shell
streaming and real browser loading/hydration across retained releases A and B.

Installed setup: `@tanstack/oracles` 0.0.4, Vitest 4.1.12, fast-check 4.11.0,
and `@tanstack/eslint-plugin-oracles` 0.0.1. Oracle-specific ESLint checks remain
unconfigured: typescript-eslint 8's peer range ends before this repository's
TypeScript 7. Rslint and the separate oracle typecheck run normally. No forced
peer installation, TypeScript downgrade, or committed skill copies are needed.
