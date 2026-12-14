// no bubblewrap: the pattern check takes over, and pi says so; run by test/run.sh
import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";
import { load } from "./harness.ts";

const S = path.dirname(new URL(import.meta.url).pathname);
const repo = `${S}/repo`;
const FC = process.env.CLAUDE_CONFIG_DIR;
if (FC === undefined)
	throw new Error("CLAUDE_CONFIG_DIR is set by test/run.sh");
const M = `${FC}/projects/${repo.replace(/[^a-zA-Z0-9]/g, "-")}/memory`;
const x = await load(`${S}/mem-nobwrap.ts`);
await x.h.session_start({}, x.ctx(repo));

test("warns once when no sandbox", () => {
	assert.ok(
		x.notes.some((n) => /bwrap\) is not installed.*pattern check/.test(n)),
		x.notes.join(),
	);
});

const b = async (c: string) =>
	!!(
		await x.h.tool_call(
			{ toolName: "bash", input: { command: c } },
			x.ctx(repo),
		)
	)?.block;
const pm = M.replace(FC, "~/.claude"); // the pattern check knows the default spelling

test("pattern check active as fallback", async () => {
	assert.ok(await b(`echo x >> ${pm}/MEMORY.md`), "append blocked");
	assert.ok(
		await b(`echo x > \${HOME}/.claude/projects/a/x.md`),
		"redirect blocked",
	);
	assert.ok(await b("find ~/.claude/projects -delete"), "find -delete blocked");
});

test("reads pass the pattern check", async () => {
	assert.ok(!(await b(`head -1 ${pm}/MEMORY.md`)), "read allowed");
});

test("bash still runs without a sandbox", async () => {
	const r = await x.bash(repo, "echo unsandboxed-ok");
	assert.ok(r.text.includes("unsandboxed-ok"), r.text);
});

test("/memory reports the fallback", async () => {
	assert.ok(x.cmds.memory, "/memory command registered");
	await x.cmds.memory.handler("", x.ctx(repo));
	assert.match(x.notes.at(-1) ?? "", /pattern check only/);
});
