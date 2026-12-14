// the macOS branch with a stand-in sandbox-exec (Seatbelt itself is not exercised); run by test/run.sh
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { load } from "./harness.ts";

const S = path.dirname(new URL(import.meta.url).pathname);
const repo = `${S}/repo`;
const FC = process.env.CLAUDE_CONFIG_DIR;
if (FC === undefined)
	throw new Error("CLAUDE_CONFIG_DIR is set by test/run.sh");
const x = await load(`${S}/mem-mac.ts`);
await x.h.session_start({}, x.ctx(repo));

test("mac path: probe passed, no warning", () => {
	assert.equal(x.notes.length, 0, x.notes.join());
});

test("/memory reports sandbox-exec", async () => {
	assert.ok(x.cmds.memory, "/memory command registered");
	await x.cmds.memory.handler("", x.ctx(repo));
	assert.match(x.notes.at(-1) ?? "", /sandboxed \(sandbox-exec\)/);
});

test("command survives wrapping", async () => {
	const r = await x.bash(
		repo,
		`echo "it's \\"q\\" $((1+2))"; printf '%s|' a'b' "c d"; echo; pwd`,
	);
	assert.ok(r.text.includes(`it's "q" 3`), r.text);
	assert.ok(r.text.includes("ab|c d|"), r.text);
	assert.ok(r.text.includes(repo), r.text);
});

// profiles.log is written by the stand-in sandbox-exec during the test above
const profile = () =>
	fs.readFileSync(`${S}/profiles.log`, "utf8").split("\n----\n")[0] ?? "";

test("profile shape", () => {
	const prof = profile();
	console.log(prof);
	assert.ok(
		prof.startsWith(
			"(version 1)\n(allow default)\n(deny file-write* (subpath ",
		),
		prof,
	);
});

test("protects the projects folder", () => {
	assert.ok(profile().includes(JSON.stringify(`${FC}/projects`)));
});
