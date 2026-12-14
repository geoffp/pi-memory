# Contributing

pi-memory is a small, single-maintainer project. Keep changes focused, and open an issue
first for anything large.

## Setup

- Node 26 for development (`nvm use` reads `.nvmrc`); the package itself supports
  Node >= 22.19 (`engines`).
- `npm ci`
- `npm run check` — typecheck, lint, and the full test suite. This is what CI runs.

## Tests

`npm test` runs everything in a fresh temporary folder; nothing under `~/.claude` or
`~/.pi` is touched. It needs:

- git;
- bubblewrap on Linux for the sandbox suite (skipped with a note elsewhere);
- pi's package code — the release the `pi` launcher runs, or
  `PI_PKG=/path/to/@earendil-works/pi-coding-agent/dist/index.js`.

The macOS suite uses a stand-in `sandbox-exec`: it checks the profile text and quoting,
not Seatbelt itself.

## Style

Biome (`npm run lint`, `npm run format`): tabs, double quotes, 80 columns. TypeScript
runs directly through Node's type stripping — no enums, namespaces, or other
non-erasable syntax (`erasableSyntaxOnly` in `tsconfig.json`).

## Pull requests

CI runs the full check on Node 26 and the Node 22.x engines floor. Keep the runtime
dependency-free: the zero-dependency posture is the project's main security property
alongside the sandbox.
