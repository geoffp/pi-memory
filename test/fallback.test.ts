// no bubblewrap: the pattern check takes over, and pi says so; run by test/run.sh

import * as path from "node:path";
import { done, load, ok } from "./harness.ts";

const S = path.dirname(new URL(import.meta.url).pathname);
const repo = `${S}/repo`;
const FC = process.env.CLAUDE_CONFIG_DIR!;
const M = `${FC}/projects/${repo.replace(/[^a-zA-Z0-9]/g, "-")}/memory`;
const x = await load(`${S}/mem-nobwrap.ts`);
await x.h.session_start({}, x.ctx(repo));
ok(
	x.notes.some((n) => /bwrap\) is not installed.*pattern check/.test(n)),
	"warns once when no sandbox",
	x.notes.join(),
);
const b = async (c: string) =>
	!!(
		await x.h.tool_call(
			{ toolName: "bash", input: { command: c } },
			x.ctx(repo),
		)
	)?.block;
const pm = M.replace(FC, "~/.claude"); // the pattern check knows the default spelling
ok(
	(await b(`echo x >> ${pm}/MEMORY.md`)) &&
		(await b(`echo x > \${HOME}/.claude/projects/a/x.md`)) &&
		(await b(`find ~/.claude/projects -delete`)),
	"pattern check active as fallback",
);
ok(!(await b(`head -1 ${pm}/MEMORY.md`)), "reads pass the pattern check");
const r = await x.bash(repo, "echo unsandboxed-ok");
ok(
	r.text.includes("unsandboxed-ok"),
	"bash still runs without a sandbox",
	r.text,
);
await x.cmds.memory.handler("", x.ctx(repo));
ok(/pattern check only/.test(x.notes.at(-1)!), "/memory reports the fallback");
done();
