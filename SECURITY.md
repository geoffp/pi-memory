# Security policy

## Reporting a vulnerability

Please report vulnerabilities through GitHub's private vulnerability reporting:
<https://github.com/geoffp/pi-memory/security/advisories/new>.

If that page is not available to you, email the maintainer (geoffp@gmail.com, the commit
author address) instead. Please do not open a public issue for a security problem.

## Scope

- pi-memory guards an agent's *mistakes*: it makes Claude Code's memory folders read-only
  for pi's write/edit tools, and runs bash inside a sandbox that mounts them read-only.
  It is **not a security boundary** against an adversarial agent or untrusted code the
  agent runs (see the README, "Read-only enforcement"). That is by design; reports about
  it are not vulnerabilities.
- The extension itself makes no network calls and has no runtime dependencies. It reads
  and writes memory Markdown files, and wraps bash with bubblewrap (Linux) or
  sandbox-exec (macOS) when one is available.
