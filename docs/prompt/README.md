# Where the memory prompt came from

The memory section in `memory.ts` is a **clean-room** text. It was written from Claude Code's public [memory documentation](https://code.claude.com/docs/en/memory), from this extension's own mechanics, and from design reasoning. Claude Code's built-in instructions were not used. Neither author opened the earlier prompt text, its git history, or any memory files Claude Code had written.

- [`v1.md`](v1.md): the first draft. It holds the template, a source for every rule, and the decisions the docs leave open.
- [`v2.md`](v2.md): v1 revised for small local models. It holds the template now in `memory.ts`, an updated source table, each change with its reason (evidence or general expectation, marked), a test plan for v1 against v2 on a real model, and the decisions taken.

The test plan has not been run yet.
