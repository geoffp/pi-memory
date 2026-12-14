// load an extension copy with a fake pi API; returns handlers, the registered bash tool, a ctx maker
export async function load(file: string) {
	const ext = (await import(file)).default;
	const h: Record<string, Function> = {};
	const tools: Record<string, any> = {};
	const notes: string[] = [];
	const cmds: Record<string, any> = {};
	ext({
		on: (n: string, f: Function) => (h[n] = f),
		registerTool: (t: any) => (tools[t.name] = t),
		registerCommand: (n: string, c: any) => (cmds[n] = c),
	});
	const ctx = (cwd: string, trusted = true) => ({
		cwd,
		hasUI: true,
		isProjectTrusted: () => trusted,
		ui: { notify: (m: string) => notes.push(m) },
		sessionManager: {
			getSessionId: () => "test",
			getSessionFile: () => undefined,
		},
		model: undefined,
		thinkingLevel: undefined,
	});
	const bash = async (cwd: string, command: string, timeout?: number) => {
		try {
			const r = await tools.bash.execute(
				"id",
				{ command, timeout },
				undefined,
				undefined,
				ctx(cwd),
			);
			const text = r.content.map((c: any) => c.text).join("");
			return { text, err: /Command exited with code [1-9]/.test(text) };
		} catch (e) {
			return { text: String((e as Error).message), err: true };
		}
	};
	const section = async (cwd: string, trusted = true) => {
		const ev: any = { systemPromptOptions: { sections: {} } };
		await h.before_agent_start(ev, ctx(cwd, trusted));
		return ev.systemPromptOptions.sections.memory as string;
	};
	return { h, tools, notes, cmds, ctx, bash, section };
}
let bad = 0;
export const ok = (cond: boolean, msg: string, extra = "") => {
	if (!cond) bad++;
	console.log(cond ? "ok  " : "FAIL", msg, cond ? "" : extra);
};
export const done = () => {
	console.log(bad ? `${bad} FAILED` : "all passed");
	process.exit(bad);
};
