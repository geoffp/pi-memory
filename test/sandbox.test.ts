// Linux: bash in bubblewrap, against a fake Claude folder (CLAUDE_CONFIG_DIR); run by test/run.sh

import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { load } from "./harness.ts";

const S = path.dirname(new URL(import.meta.url).pathname);
const FC = process.env.CLAUDE_CONFIG_DIR;
if (FC === undefined)
	throw new Error("CLAUDE_CONFIG_DIR is set by test/run.sh");
const repo = `${S}/repo`;
const slug = (p: string) => p.replace(/[^a-zA-Z0-9]/g, "-");
const M = `${FC}/projects/${slug(repo)}/memory`;
const listing = () => execSync(`find ${FC} | sort`).toString();
const before = listing();
const x = await load(`${S}/mem.ts`);
await x.h.session_start({}, x.ctx(repo));

// The repo project's memory section, captured once. Nothing between here and where the old
// script captured it mutates the memory folders, and the save-recipe checks below derive
// from it. The recipe tests run much later, against these captured commands.
const s = await x.section(repo);
const folderOf = (text: string): string => {
	const folder = text.match(/^Your folder: (.+)$/m)?.[1];
	assert.ok(folder, "section has a 'Your folder:' line");
	return folder;
};
const PF = folderOf(s);
const step1 = s.match(/^1\. bash: `(.+)`$/m)?.[1];
assert.ok(step1, "section has the step 1 command");
const step3 = s.match(
	/^```\n(cat >> [^\n]+\n)- \[<name>\]\(<file name>\): <description>\n(EOF\nwc -l < [^\n]+)\n```$/m,
);
assert.ok(step3, "section has the step 3 command");

test("sandbox found: no warning", () => {
	assert.equal(x.notes.length, 0, x.notes.join());
});

test("/memory reports bwrap", async () => {
	assert.ok(x.cmds.memory, "/memory command registered");
	await x.cmds.memory.handler("", x.ctx(repo));
	assert.match(x.notes.at(-1) ?? "", /sandboxed \(bwrap\)/);
});

const rel = M.replace(FC, "$CLAUDE_CONFIG_DIR");
for (const c of [
	`echo x > ${M}/zz1.md`,
	`echo x >> "${rel}/MEMORY.md"`,
	`cd ${M} && echo x > zz2.md`,
	`python3 -c "open('${M}/zz3.md','w').write('x')"`,
	`v=projects; echo x > ${FC}/$v/zz4.md`,
	`mkdir -p ${M}/zz5`,
	`rm -f ${M}/MEMORY.md`,
	`find ${M} -name '*.md' -delete`,
	`sed -i s/Goal/Gone/ ${M}/MEMORY.md`,
	`mv ${M}/goal.md ${S}/`,
	`ln -s /etc/passwd ${M}/zz6`,
	`touch ${FC}/projects/zz7`,
]) {
	test(`refused (read-only): ${c.slice(0, 60)}`, async () => {
		const r = await x.bash(repo, c);
		assert.ok(r.err, r.text.slice(0, 200));
		assert.match(r.text, /Read-only file system/);
	});
}

test("refused (read-only): started inside Claude's folder", async () => {
	const r = await x.bash(M, "echo x > zz8.md");
	assert.ok(r.err, r.text.slice(0, 200));
	assert.match(r.text, /Read-only file system/);
});

test("refused (read-only): started above Claude's folder", async () => {
	const r = await x.bash(FC, "echo x > projects/zz9");
	assert.ok(r.err, r.text.slice(0, 200));
	assert.match(r.text, /Read-only file system/);
});

// In bubblewrap's user namespace only our own uid is mapped; outside it, the whole range is.
const unmapped = /^\s*0\s+0\s+4294967295\s*$/m;

test("a command that doesn't name Claude's folders runs unsandboxed", async () => {
	const r = await x.bash(repo, "cat /proc/self/uid_map");
	assert.match(r.text, unmapped);
});

test("a command that names Claude's folders is sandboxed", async () => {
	const r = await x.bash(repo, `cat /proc/self/uid_map; ls ${M} >/dev/null`);
	assert.doesNotMatch(r.text, unmapped);
});

test("fake Claude folder unchanged", () => {
	assert.equal(listing(), before);
});

test("read a Claude memory", async () => {
	const r = await x.bash(repo, `head -1 ${M}/MEMORY.md`);
	assert.ok(r.text.includes("[Goal]"), r.text);
});

test("copy a memory out", async () => {
	const r = await x.bash(
		repo,
		`cp ${M}/MEMORY.md ${S}/copy.md && wc -l < ${S}/copy.md`,
	);
	assert.ok(!r.err, r.text);
	assert.ok(fs.existsSync(`${S}/copy.md`), r.text);
});

test("unrelated rm beside a read", async () => {
	const r = await x.bash(
		repo,
		`rm -f ${S}/scratchfile; cat ${M}/MEMORY.md | wc -l`,
	);
	assert.ok(!r.err, r.text);
});

test("arrow in a string", async () => {
	const r = await x.bash(repo, "echo 'docs -> ~/.claude/projects'");
	assert.ok(r.text.includes("docs ->"), r.text);
});

test("ordinary write, git, cwd", async () => {
	const r = await x.bash(
		repo,
		"echo hi > out.txt && cat out.txt && git status --short | head -2; echo $PWD",
	);
	assert.ok(r.text.includes("hi") && r.text.includes(repo), r.text);
});

test("exit code reported", async () => {
	const r = await x.bash(repo, "exit 3");
	assert.ok(r.err && /3/.test(r.text), r.text);
});

test("stdout and stderr", async () => {
	const r = await x.bash(repo, "echo out; echo err >&2");
	assert.ok(r.text.includes("out") && r.text.includes("err"), r.text);
});

test("quoting survives wrapping", async () => {
	const r = await x.bash(
		repo,
		`echo "it's \\"quoted\\" \\$HOME"; printf '%s\\n' a'b'c`,
	);
	assert.ok(r.text.includes(`it's "quoted"`) && r.text.includes("abc"), r.text);
});

test("timeout kills the sandboxed tree", async () => {
	const tag = `zzsleep${Date.now()}`;
	// naming Claude's folder puts the command in the sandbox
	const r = await x.bash(
		repo,
		`: ${M}; bash -c 'exec -a $0 sleep 40' ${tag} & wait`,
		2,
	);
	await new Promise((res) => setTimeout(res, 700));
	let left = "";
	try {
		// no shell between: one whose command line holds the tag would match itself
		left = execFileSync("pgrep", ["-f", tag]).toString();
	} catch {}
	assert.ok(r.err, `${r.text.slice(0, 120)} left=${left}`);
	assert.equal(left, "", `${r.text.slice(0, 120)} left=${left}`);
});

const blk = async (tool: string, p: string) =>
	!!(await x.h.tool_call({ toolName: tool, input: { path: p } }, x.ctx(repo)))
		?.block;

test("write/edit guard", async () => {
	assert.ok(await blk("write", `@${M}/x.md`), "@-prefixed path blocked");
	assert.ok(await blk("edit", `file://${M}/MEMORY.md`), "file:// path blocked");
	assert.ok(!(await blk("write", `${S}/ok.md`)), "path outside is allowed");
});

test("bash isn't replaced (other extensions, such as pi-bg-tasks, may own it)", () => {
	assert.deepEqual(Object.keys(x.tools), []);
});

test("tool_call wraps only commands that may touch Claude's folders", async () => {
	const touch = { command: `ls ${M}` };
	const plain = { command: "echo hi" };
	await x.h.tool_call({ toolName: "bash", input: touch }, x.ctx(repo));
	await x.h.tool_call({ toolName: "bash", input: plain }, x.ctx(repo));
	assert.match(touch.command, /^exec '\S*bwrap' /, touch.command);
	assert.equal(plain.command, "echo hi");
});

test("no pattern check while sandboxed (sandbox does it)", async () => {
	const r = await x.h.tool_call(
		{ toolName: "bash", input: { command: `rm ${M}/x` } },
		x.ctx(repo),
	);
	assert.equal(r?.block ?? false, false);
});

test("section shows Claude's index, marked read-only", () => {
	assert.ok(s.includes("[Goal](goal.md)"), s);
	assert.ok(s.includes(`Folder: ${M}`), s);
	assert.ok(s.includes("READ-ONLY"), s);
});

test("empty pi index shown as (none yet); no unfilled placeholders", () => {
	assert.ok(s.includes("(none yet)"), s);
	assert.ok(!/\$\{\w+\}/.test(s), s);
});

test("a </memory> in an index is neutralised", () => {
	assert.ok(s.includes("&lt;/memory>"), s);
	assert.ok(!s.includes("</memory>"), s);
});

test("worktree uses the main repo's folders", async () => {
	const wt = `${S}/repo-wt`;
	execSync(`git -C ${repo} worktree add -q ${wt} -b wt 2>/dev/null || true`);
	await x.h.session_start({}, x.ctx(wt));
	const sw = await x.section(wt);
	assert.ok(sw.includes(`Folder: ${M}`), sw);
	assert.ok(sw.includes(slug(repo)), sw);
	assert.ok(!sw.includes(slug(wt)), sw);
});

// autoMemoryDirectory: user setting, and project setting only when trusted
const AM = `${S}/automem`;

test("user autoMemoryDirectory honoured", async () => {
	fs.mkdirSync(AM, { recursive: true });
	fs.writeFileSync(
		`${AM}/MEMORY.md`,
		"- [Auto](a.md) — from autoMemoryDirectory\n",
	);
	fs.writeFileSync(
		`${FC}/settings.json`,
		JSON.stringify({ autoMemoryDirectory: AM }),
	);
	await x.h.session_start({}, x.ctx(repo));
	assert.ok((await x.section(repo)).includes("from autoMemoryDirectory"));
});

test("autoMemoryDirectory is read-only too", async () => {
	// the user setting from the previous test is still in place
	await x.h.session_start({}, x.ctx(repo));
	const r = await x.bash(repo, `echo x >> ${AM}/MEMORY.md`);
	assert.ok(r.err, r.text.slice(0, 200));
	assert.match(r.text, /Read-only file system/);
	fs.rmSync(`${FC}/settings.json`);
});

const PAM = `${S}/projmem`;

test("project autoMemoryDirectory when trusted", async () => {
	fs.mkdirSync(PAM, { recursive: true });
	fs.writeFileSync(
		`${PAM}/MEMORY.md`,
		"- [Proj](p.md) — from project setting\n",
	);
	fs.mkdirSync(`${repo}/.claude`, { recursive: true });
	fs.writeFileSync(
		`${repo}/.claude/settings.json`,
		JSON.stringify({ autoMemoryDirectory: PAM }),
	);
	await x.h.session_start({}, x.ctx(repo, true));
	assert.ok((await x.section(repo, true)).includes("from project setting"));
});

test("ignored when untrusted", async () => {
	await x.h.session_start({}, x.ctx(repo, false));
	assert.ok(!(await x.section(repo, false)).includes("from project setting"));
	fs.rmSync(`${repo}/.claude`, { recursive: true });
});

// long paths: pi slug capped; Claude's long folder found by prefix
test("long Claude folder found by prefix", async () => {
	const long = `${S}/${"d".repeat(230)}`;
	fs.mkdirSync(long, { recursive: true });
	const ls = slug(long);
	fs.mkdirSync(`${FC}/projects/${ls.slice(0, 200)}-abc123/memory`, {
		recursive: true,
	});
	fs.writeFileSync(
		`${FC}/projects/${ls.slice(0, 200)}-abc123/memory/MEMORY.md`,
		"- [Long](l.md) — long path memory\n",
	);
	await x.h.session_start({}, x.ctx(long));
	const sl = await x.section(long);
	assert.ok(sl.includes("long path memory"), sl);
});

test("pi folder name capped", async () => {
	const long = `${S}/${"d".repeat(230)}`;
	await x.h.session_start({}, x.ctx(long));
	const piFolder = folderOf(await x.section(long));
	assert.ok(
		path.basename(piFolder).length <= 213,
		`${path.basename(piFolder).length}`,
	);
});

test("no empty pi folder created at start", async () => {
	const long = `${S}/${"d".repeat(230)}`;
	await x.h.session_start({}, x.ctx(long));
	assert.ok(!fs.existsSync(folderOf(await x.section(long))));
});

// the prompt's save recipe, run through the sandboxed bash exactly as the section writes it
test("recipe step 1 creates and lists pi's folder", async () => {
	const rr = await x.bash(repo, step1);
	assert.ok(!rr.err, rr.text);
	assert.ok(fs.existsSync(PF), rr.text);
});

test("recipe step 3 appends the line verbatim and prints the count", async () => {
	const entry = `- [Odd \`name\`](feedback_odd.md): it's "quoted", costs $5 and has a \\ backslash`;
	const rr = await x.bash(repo, `${step3[1]}${entry}\n${step3[2]}`);
	assert.match(rr.text.trim(), /^\s*1\s*$/, rr.text);
	assert.equal(fs.readFileSync(`${PF}/MEMORY.md`, "utf8"), `${entry}\n`);
});

test("a second append counts 2", async () => {
	const rr = await x.bash(
		repo,
		`${step3[1]}- [Two](user_two.md): second\n${step3[2]}`,
	);
	assert.equal(rr.text.trim(), "2", rr.text);
});

// session start repairs a missing final newline in pi's index (and leaves Claude's alone)
test("final newline added to pi's index only", async () => {
	fs.writeFileSync(`${PF}/MEMORY.md`, "- [A](a.md): no newline at end");
	const claudeBefore = fs.readFileSync(`${M}/MEMORY.md`, "utf8");
	await x.h.session_start({}, x.ctx(repo));
	assert.ok(fs.readFileSync(`${PF}/MEMORY.md`, "utf8").endsWith("end\n"));
	assert.equal(fs.readFileSync(`${M}/MEMORY.md`, "utf8"), claudeBefore);
});

// with Claude's index empty, the read-only block is left out
test("no Claude block when its index is empty; pi's index shown", async () => {
	fs.renameSync(`${M}/MEMORY.md`, `${M}/MEMORY.bak`);
	await x.h.session_start({}, x.ctx(repo));
	const s0 = await x.section(repo);
	try {
		assert.ok(!s0.includes("READ-ONLY"), s0);
		assert.ok(s0.includes("no newline at end"), s0);
	} finally {
		fs.renameSync(`${M}/MEMORY.bak`, `${M}/MEMORY.md`);
	}
});
