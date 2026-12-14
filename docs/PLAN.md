# Plan: Node/TypeScript best practices for pi-memory

Date: 2026-12-14. Status: all six phases landed 2026-12-14.
Research behind it: `~/src/local-ai/research/2026-12-14-node-ts-best-practices.md` (sources,
verified commands, caveats).

## Shape of the project (why the plan looks like this)

pi-memory is a pi package: one ESM TypeScript file (`index.ts`) that pi loads through jiti —
no build step, no runtime dependencies, tests run the TypeScript directly with Node's type
stripping. That shape is already correct for a pi extension (pi's docs say extensions load
without compilation; host packages belong in `peerDependencies`). So the best practices that
apply are the ones around the code, not build tooling:

1. type-checking (a tsconfig + `tsc --noEmit`),
2. lint + format (one tool),
3. dependency hygiene (devDependencies, lockfile, engines),
4. CI,
5. release hygiene (CHANGELOG.md, README).

Explicitly **not** wanted: a build step, bundler, tsx/ts-node, husky/lint-staged, runtime
dependencies, or moving tests into the published package surface.

## Decisions

| # | Decision | Status (2026-12-14) |
|---|----------|---------------------|
| 1 | Lint/format tool | **Biome** — decided (user). |
| 2 | `noUncheckedIndexedAccess` | **Enabled** (2026-12-14). After the Phase 4 harness retyping the count fell 28 → 8; all 8 fixed (regex captures extracted and `assert.ok`-narrowed, `x.cmds.memory` guarded, `split(...)[0] ?? ""`, and an `index.ts` `hits[0]` guard that preserves the `length === 1` logic). `npm run check` green. |
| 3 | Test runner | **`node:test`** (native, zero dependencies) — decided (user): standardize on **Node 26** for development. Migrate the custom ok/done harness; see Phase 4. |
| 4 | CI node version | **26.x** (standardized); optional extra 22.x job to guard the engines floor. |

## Phase 1 — Type-checking (done 2026-12-14)

- Add `tsconfig.json` (type-check only, nothing emitted):
  ```json
  {
    "compilerOptions": {
      "target": "esnext",
      "module": "nodenext",
      "strict": true,
      "verbatimModuleSyntax": true,
      "erasableSyntaxOnly": true,
      "allowImportingTsExtensions": true,
      "noEmit": true,
      "types": ["node"],
      "skipLibCheck": true
    },
    "include": ["index.ts", "test"]
  }
  ```
  - `erasableSyntaxOnly` + `verbatimModuleSyntax` guard the type-stripping constraint (no
    enums/namespaces/parameter properties; imports stay explicit) — the Node-documented
    baseline for running TS directly. `allowImportingTsExtensions` covers the tests'
    `./harness.ts` imports (valid because `noEmit`).
- Add devDependencies: `typescript` (7.0.2 verified working with `--noEmit`),
  `@types/node` (^22, matching the engines floor, as pi itself does), and
  `@earendil-works/pi-coding-agent` (so `tsc` resolves the import's types; peer stays `"*"`).
  Safe for users: pi installs git-package dependencies with `--omit=dev` (verified in pi's
  `core/package-manager.js`).
- Commit `package-lock.json` (generate with `npm install`).
- Script: `"typecheck": "tsc --noEmit"`.
- **Verify:** `npm run typecheck` exits 0. (Already verified in a scratch copy: 0 errors.)

## Phase 2 — package.json hygiene (done 2026-12-14)

- `"engines": { "node": ">=22.19.0" }` — pi's own floor; also means type stripping is on by
  default (since 22.18), so the `--experimental-strip-types` flag in `test/run.sh` is
  unnecessary. Keep the flag for now or drop it; both verified to work on node 22–26.
- Scripts:
  ```json
  "scripts": {
    "test": "test/run.sh",
    "typecheck": "tsc --noEmit",
    "lint": "biome check .",
    "format": "biome check --write .",
    "check": "npm run typecheck && npm run lint && npm test"
  }
  ```
- Keep `private`, `type: module`, `peerDependencies` as they are; keep the `pi-package`
  keyword (gallery eligibility). `files` is irrelevant while installing from git/local; add
  it only if the package is ever published to npm.
- `.nvmrc` with `26` (added 2026-12-14): the development version, so `nvm use` (and fnm and
  friends, which read it) select it. The `engines` floor stays 22.19 for users; CI reads the
  same file (Phase 5).
- **Verify:** `npm test` still passes; `node -e` sanity that nothing else changed.

## Phase 3 — Lint and format (Biome) (done 2026-12-14)

- Add `@biomejs/biome` devDependency and `biome.json`:
  ```json
  {
    "vcs": { "enabled": true, "clientKind": "git", "useIgnoreFile": true },
    "formatter": { "enabled": true, "indentStyle": "tab" },
    "javascript": { "formatter": { "quoteStyle": "double" } },
    "linter": { "enabled": true, "rules": { "recommended": true } }
  }
  ```
  (tabs + double quotes match the existing hand style; verified Biome accepts this config.)
- Run `npm run format` once and commit the reformat as its own commit. Verified: it reflows
  some compact test-file style; it does **not** touch the lines `test/run.sh` seds anchor on
  (`^const PI_MEMORY = .*`, the import line, the platform checks).
- Triage the recommended-rule diagnostics; fix or disable per rule with a comment, don't
  blanket-disable.
- **Verify:** `npm run lint` exits 0; `npm test` still passes after the reformat.
- Done 2026-12-14, with deviations: config is `biome.jsonc` (the overrides need comments);
  Markdown excluded via `files.includes` (the docs are curated prose, `docs/prompt/` is
  archival — Biome 2.x formats `.md` by default, whitespace-only). Temporary `test/**`
  overrides (`noExplicitAny`, `noBannedTypes`, `noNonNullAssertion`) to be removed with the
  Phase 4 harness retyping. `useTemplate` and one false-positive message fixed in code;
  `readJson` typed and the `section!` assertion removed. The reformat was larger than
  estimated (~200 lines in `index.ts` at the 80-column default); lint fixes landed in the
  same commit rather than a separate one.

## Phase 4 — Migrate tests to the native runner (done 2026-12-14)

Decided: standardize on Node 26 for development and use `node:test` — stable since node 20,
discovers and runs `.test.ts` via type stripping natively (verified). No test dependencies.

- `test/harness.ts`: keep the fake-pi-API helpers (`load`, `ctx`, `bash`, `section`); drop the
  custom `ok`/`done` counting in favour of `node:test`'s `test()` + `node:assert/strict`.
  Give the fake API proper types while here (this is also what a later
  `noUncheckedIndexedAccess` pass needs).
- Suite files: wrap each `ok(...)` in a named `test(...)` with an assertion. Tests stay
  sequential within a file (node:test's default), which the suites rely on (shared fixture
  state, before/after folder listings).
- `test/run.sh`: fixture setup unchanged (temp dir, seds, fake `CLAUDE_CONFIG_DIR`); run each
  suite with `node --test <suite>.test.ts`, sequentially as now (the suites share the fixture
  dir; do not let node run them in parallel). Drop `--experimental-strip-types` and the
  experimental-warning grep — unnecessary on the engines floor (22.18+) and on 26.
- **Verify:** `npm test` passes on Linux with and without bubblewrap; a deliberately broken
  assertion fails the run with a named test.
- Done 2026-12-14: 52 named tests (sandbox 42, fallback 5, macos 5) on `node:test` +
  `node:assert/strict`; the temporary `test/**` Biome overrides are removed (harness retyped:
  `TestCtx`, `FakeHandlers`, `FakeTool`, …). `run.sh` now runs `node --test <suite>` (flag and
  warning grep dropped). Note: pi's bash `execute` reads the working directory from its
  trailing context argument, so the harness passes `ctx(cwd)` through (dropping it breaks the
  cwd test — verified). Negative check done: a broken assertion fails by name, exit 1.

## Phase 5 — CI (GitHub Actions) (done 2026-12-14)

- `.github/workflows/ci.yml`: on push + pull request, `ubuntu-latest`, node **26.x**
  (standardized for development):
  ```yaml
  steps:
    - uses: actions/checkout@v7
    - uses: actions/setup-node@v7
      with: { node-version-file: .nvmrc, cache: npm }
    - run: npm ci
    - run: npm run typecheck
    - run: npm run lint
    - run: npm test
  ```
  (v7.0.1 / v7.2.0 were the latest majors on 2026-12-14; bump as needed.) `node-version-file`
  keeps `.nvmrc` the single source of truth. Optional: add a 22.x job (explicit
  `node-version: 22.x`) to guard the `engines` floor — the migrated suites still run there
  (node:test is stable since 20, type stripping default since 22.18).
- **bubblewrap caveat (important):** GitHub-hosted Ubuntu 24.04 restricts unprivileged user
  namespaces with AppArmor, so non-setuid `bwrap` fails with "setting up uid map: Permission
  denied" unless relaxed. Before `npm test`, add:
  ```yaml
    - name: Ensure bubblewrap and user namespaces
      run: |
        if ! command -v bwrap >/dev/null; then
          sudo apt-get update && sudo apt-get install -y bubblewrap
        fi
        sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
        bwrap --dev-bind / / --die-with-parent -- /bin/true   # probe: fails loudly if unsupported
  ```
  Source: GitHub community discussion #213269 and runner-images issue #10443 (Nov 2026).
  Without this the sandbox suite fails (it asserts the sandbox exists) even though the
  extension itself degrades gracefully.
- No macOS job needed: the macos suite uses a stand-in `sandbox-exec` and runs on Linux.
- **Verify:** first CI run green; if the probe step fails, the sandbox suite's failure is
  expected and the caveat above is the fix.
- Done 2026-12-14: `.github/workflows/ci.yml` with two jobs — `test` (`node-version-file:
  .nvmrc`, Node 26) and `test-engines-floor` (pinned `22.x`) — each running the bubblewrap /
  userns step, then `npm ci`, typecheck, lint, `npm test`. Two deviations from the snippet
  above, both necessary: (1) `npm test` sets `PI_PKG` to the locked devDependency
  `node_modules/@earendil-works/pi-coding-agent/dist/index.js` — pi is not installed on the
  runner, so without this the suites cannot find pi's package (verified: with `PI_PKG` set the
  suite passes 52/52 against the devDep copy); (2) the `push` trigger is filtered to `main` so
  PR branches do not run CI twice. First-run verification happens on push, not locally.

## Phase 6 — Release hygiene (done 2026-12-14)

- Add `CHANGELOG.md` at the root with the initial release
  (`## [0.1.0] - 2026-12-13` style headings). pi shows package changelog entries to users
  after updates, matched against `package.json` `version` (pi's docs/packages.md) — right now
  updaters see nothing.
- Update `README.md`:
  - Tests/development section: `npm test`, `npm run typecheck`, `npm run lint`; development
    and tests standardize on **Node 26**; the package's engines floor stays "22.19 or later"
    (pi's own requirement; was documented as "22.6 or later" — that was the type-stripping
    flag's floor).
  - Optional: CI badge once the workflow exists.
- Going forward: bump `version` + add a CHANGELOG entry per release; that is what pi's
  changelog feature surfaces.
- **Verify:** `pi install /path/to/pi-memory` still loads; `/memory` works; a version bump +
  changelog entry shows under "Extension Updates" after an update.
- Done 2026-12-14: `CHANGELOG.md` (`## [0.1.0] - 2026-12-13`), verified with pi's own parser
  (`parseChangelog` returns 0.1.0; `getNewEntries` matches it against `package.json`'s version).
  README: Tests section now lists `npm test`/`typecheck`/`lint`/`check`, Node 26 for development,
  engines floor 22.19 (was "22.6"); CI badge added under the title. `pi -e … --list-models`
  still loads. Note: Biome 2.x also formats `.yml`, so it added the missing trailing newline to
  `ci.yml` (amended into the Phase 5 commit).

## Order and effort

Phases 1 → 2 → 3 are one sitting (small): tsconfig + devDeps + lockfile, package.json fields,
Biome + one reformat commit. Phase 4 (test migration) is the largest piece but still small-to-
medium: harness retyping, three suites, run.sh simplification. Phase 5 after that; 6 is small
and independent. Each phase ends with its verify command passing; nothing changes at runtime
for users (all additions are dev-side; `--omit=dev` verified).

## Out of scope (decided)

- No build step, bundler, tsx/ts-node (jiti + native type stripping cover it).
- No husky/lint-staged (single maintainer + CI is enough).
- No runtime dependencies (keep the zero-dep posture; it is the project's main security
  property alongside the sandbox).
- No npm publishing yet (private; git/local install only).
