// the macOS branch with a stand-in sandbox-exec (Seatbelt itself is not exercised); run by test/run.sh

import * as fs from "node:fs";
import * as path from "node:path";
import { done, load, ok } from "./harness.ts";

const S = path.dirname(new URL(import.meta.url).pathname);
const repo = `${S}/repo`;
const x = await load(`${S}/mem-mac.ts`);
await x.h.session_start({}, x.ctx(repo));
ok(x.notes.length === 0, "mac path: probe passed, no warning", x.notes.join());
await x.cmds.memory.handler("", x.ctx(repo));
ok(
	/sandboxed \(sandbox-exec\)/.test(x.notes.at(-1)!),
	"/memory reports sandbox-exec",
);
const r = await x.bash(
	repo,
	`echo "it's \\"q\\" $((1+2))"; printf '%s|' a'b' "c d"; echo; pwd`,
);
ok(
	r.text.includes(`it's "q" 3`) &&
		r.text.includes("ab|c d|") &&
		r.text.includes(repo),
	"command survives wrapping",
	r.text,
);
const prof = fs.readFileSync(`${S}/profiles.log`, "utf8").split("\n----\n")[0];
console.log(prof);
ok(
	prof.startsWith("(version 1)\n(allow default)\n(deny file-write* (subpath "),
	"profile shape",
);
ok(
	prof.includes(JSON.stringify(`${process.env.CLAUDE_CONFIG_DIR}/projects`)),
	"protects the projects folder",
);
done();
