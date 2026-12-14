// Linux: bash in bubblewrap, against a fake Claude folder (CLAUDE_CONFIG_DIR); run by test/run.sh
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { done, load, ok } from "./harness.ts";

const S = path.dirname(new URL(import.meta.url).pathname);
const FC = process.env.CLAUDE_CONFIG_DIR!;
const repo = `${S}/repo`;
const slug = (p: string) => p.replace(/[^a-zA-Z0-9]/g, "-");
const M = `${FC}/projects/${slug(repo)}/memory`;
const listing = () => execSync(`find ${FC} | sort`).toString();
const before = listing();
const x = await load(`${S}/mem.ts`);
await x.h.session_start({}, x.ctx(repo));
ok(x.notes.length === 0, "sandbox found: no warning", x.notes.join());
await x.cmds.memory.handler("", x.ctx(repo));
ok(
	/sandboxed \(bwrap\)/.test(x.notes.at(-1)!),
	"/memory reports bwrap",
	x.notes.at(-1),
);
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
	const r = await x.bash(repo, c);
	ok(
		r.err && /Read-only file system/.test(r.text),
		`refused (read-only): ${c.slice(0, 60)}`,
		r.text.slice(0, 200),
	);
}
ok(listing() === before, "fake Claude folder unchanged");
let r = await x.bash(repo, `head -1 ${M}/MEMORY.md`);
ok(r.text.includes("[Goal]"), "read a Claude memory", r.text);
r = await x.bash(
	repo,
	`cp ${M}/MEMORY.md ${S}/copy.md && wc -l < ${S}/copy.md`,
);
ok(!r.err && fs.existsSync(`${S}/copy.md`), "copy a memory out", r.text);
r = await x.bash(repo, `rm -f ${S}/scratchfile; cat ${M}/MEMORY.md | wc -l`);
ok(!r.err, "unrelated rm beside a read", r.text);
r = await x.bash(repo, "echo 'docs -> ~/.claude/projects'");
ok(r.text.includes("docs ->"), "arrow in a string", r.text);
r = await x.bash(
	repo,
	"echo hi > out.txt && cat out.txt && git status --short | head -2; echo $PWD",
);
ok(
	r.text.includes("hi") && r.text.includes(repo),
	"ordinary write, git, cwd",
	r.text,
);
r = await x.bash(repo, "exit 3");
ok(r.err && /3/.test(r.text), "exit code reported", r.text);
r = await x.bash(repo, "echo out; echo err >&2");
ok(
	r.text.includes("out") && r.text.includes("err"),
	"stdout and stderr",
	r.text,
);
r = await x.bash(
	repo,
	`echo "it's \\"quoted\\" \\$HOME"; printf '%s\\n' a'b'c`,
);
ok(
	r.text.includes(`it's "quoted"`) && r.text.includes("abc"),
	"quoting survives wrapping",
	r.text,
);
const tag = `zzsleep${Date.now()}`;
r = await x.bash(repo, `bash -c 'exec -a $0 sleep 40' ${tag} & wait`, 2);
await new Promise((res) => setTimeout(res, 700));
let left = "";
try {
	left = execSync(`pgrep -f ${tag}`).toString();
} catch {}
ok(
	r.err && left === "",
	"timeout kills the sandboxed tree",
	`${r.text.slice(0, 120)} left=${left}`,
);
const blk = async (tool: string, p: string) =>
	!!(await x.h.tool_call({ toolName: tool, input: { path: p } }, x.ctx(repo)))
		?.block;
ok(
	(await blk("write", `@${M}/x.md`)) &&
		(await blk("edit", `file://${M}/MEMORY.md`)) &&
		!(await blk("write", `${S}/ok.md`)),
	"write/edit guard",
);
ok(
	!(
		await x.h.tool_call(
			{ toolName: "bash", input: { command: `rm ${M}/x` } },
			x.ctx(repo),
		)
	)?.block,
	"no pattern check while sandboxed (sandbox does it)",
);
const s = await x.section(repo);
ok(
	s.includes("[Goal](goal.md)") &&
		s.includes(`Folder: ${M}`) &&
		s.includes("READ-ONLY"),
	"section shows Claude's index, marked read-only",
);
ok(
	s.includes("(none yet)") && !/\$\{\w+\}/.test(s),
	"empty pi index shown as (none yet); no unfilled placeholders",
);
ok(
	s.includes("&lt;/memory>") && !s.includes("</memory>"),
	"a </memory> in an index is neutralised",
);
// worktree -> main repo's folders
const wt = `${S}/repo-wt`;
execSync(`git -C ${repo} worktree add -q ${wt} -b wt 2>/dev/null || true`);
await x.h.session_start({}, x.ctx(wt));
const sw = await x.section(wt);
ok(
	sw.includes(`Folder: ${M}`) &&
		sw.includes(slug(repo)) &&
		!sw.includes(slug(wt)),
	"worktree uses the main repo's folders",
);
// autoMemoryDirectory: user setting, and project setting only when trusted
const AM = `${S}/automem`;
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
ok(
	(await x.section(repo)).includes("from autoMemoryDirectory"),
	"user autoMemoryDirectory honoured",
);
r = await x.bash(repo, `echo x >> ${AM}/MEMORY.md`);
ok(
	r.err && /Read-only file system/.test(r.text),
	"autoMemoryDirectory is read-only too",
	r.text.slice(0, 200),
);
fs.rmSync(`${FC}/settings.json`);
const PAM = `${S}/projmem`;
fs.mkdirSync(PAM, { recursive: true });
fs.writeFileSync(`${PAM}/MEMORY.md`, "- [Proj](p.md) — from project setting\n");
fs.mkdirSync(`${repo}/.claude`, { recursive: true });
fs.writeFileSync(
	`${repo}/.claude/settings.json`,
	JSON.stringify({ autoMemoryDirectory: PAM }),
);
await x.h.session_start({}, x.ctx(repo, true));
ok(
	(await x.section(repo, true)).includes("from project setting"),
	"project autoMemoryDirectory when trusted",
);
await x.h.session_start({}, x.ctx(repo, false));
ok(
	!(await x.section(repo, false)).includes("from project setting"),
	"ignored when untrusted",
);
fs.rmSync(`${repo}/.claude`, { recursive: true });
// long paths: pi slug capped; Claude's long folder found by prefix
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
ok(sl.includes("long path memory"), "long Claude folder found by prefix");
const piFolder = sl.match(/^Your folder: (.+)$/m)![1];
ok(
	path.basename(piFolder).length <= 213,
	"pi folder name capped",
	`${path.basename(piFolder).length}`,
);
// no stray folders: session_start no longer creates pi's folder
ok(!fs.existsSync(piFolder), "no empty pi folder created at start");
// the prompt's save recipe, run through the sandboxed bash exactly as the section writes it
const PF = s.match(/^Your folder: (.+)$/m)![1];
const step1 = s.match(/^1\. bash: `(.+)`$/m)![1];
let rr = await x.bash(repo, step1);
ok(
	!rr.err && fs.existsSync(PF),
	"recipe step 1 creates and lists pi's folder",
	rr.text,
);
const step3 = s.match(
	/^```\n(cat >> [^\n]+\n)- \[<name>\]\(<file name>\): <description>\n(EOF\nwc -l < [^\n]+)\n```$/m,
)!;
const entry = `- [Odd \`name\`](feedback_odd.md): it's "quoted", costs $5 and has a \\ backslash`;
rr = await x.bash(repo, `${step3[1] + entry}\n${step3[2]}`);
ok(
	/^\s*1\s*$/.test(rr.text.trim()) &&
		fs.readFileSync(`${PF}/MEMORY.md`, "utf8") === `${entry}\n`,
	"recipe step 3 appends the line verbatim and prints the count",
	rr.text,
);
rr = await x.bash(repo, `${step3[1]}- [Two](user_two.md): second\n${step3[2]}`);
ok(rr.text.trim() === "2", "a second append counts 2", rr.text);
// session start repairs a missing final newline in pi's index (and leaves Claude's alone)
fs.writeFileSync(`${PF}/MEMORY.md`, "- [A](a.md): no newline at end");
const claudeBefore = fs.readFileSync(`${M}/MEMORY.md`, "utf8");
await x.h.session_start({}, x.ctx(repo));
ok(
	fs.readFileSync(`${PF}/MEMORY.md`, "utf8").endsWith("end\n") &&
		fs.readFileSync(`${M}/MEMORY.md`, "utf8") === claudeBefore,
	"final newline added to pi's index only",
);
// with Claude's index empty, the read-only block is left out
fs.renameSync(`${M}/MEMORY.md`, `${M}/MEMORY.bak`);
await x.h.session_start({}, x.ctx(repo));
const s0 = await x.section(repo);
ok(
	!s0.includes("READ-ONLY") && s0.includes("no newline at end"),
	"no Claude block when its index is empty; pi's index shown",
);
fs.renameSync(`${M}/MEMORY.bak`, `${M}/MEMORY.md`);
done();
