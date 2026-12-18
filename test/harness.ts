// Load an extension copy with a fake pi API; returns the handlers, tools and commands it
// registered, plus ctx/bash/section helpers. The fake is typed against the subset these tests
// use; index.ts itself is type-checked by tsc against pi's real ExtensionAPI (tsconfig.json).

/** The subset of pi's session context these tests provide. */
export interface TestCtx {
	cwd: string;
	hasUI: boolean;
	isProjectTrusted(): boolean;
	ui: { notify(message: string, level?: string): void };
	sessionManager: {
		getSessionId(): string;
		getSessionFile(): string | undefined;
	};
	model: undefined;
	thinkingLevel: undefined;
}

/** What a tool_call handler may return to block the call. */
export interface ToolCallResult {
	block?: boolean;
	reason?: string;
}

/** The event shape before_agent_start reads and writes. */
export interface BeforeAgentStartEvent {
	systemPromptOptions: { sections: Record<string, string | undefined> };
}

/** The event shape tool_call reads. */
export interface ToolCallEventLike {
	toolName: string;
	input: Record<string, unknown>;
}

/** A registered pi tool, as far as these tests use it. pi's bash execute reads the working
 *  directory from the trailing context argument, so it is passed through here. */
export interface FakeTool {
	name: string;
	execute(
		toolCallId: string,
		input: { command: string; timeout?: number },
		signal?: unknown,
		onUpdate?: unknown,
		ctx?: TestCtx,
	): Promise<{ content: Array<{ text?: string }> }>;
}

/** A registered pi command, as far as these tests use it. */
export interface FakeCommand {
	description: string;
	handler(args: string, ctx: TestCtx): Promise<void>;
}

/** The event handlers, typed as the tests call them. The extension registers handlers typed
 *  against pi's real API; the fake stores them by event name and this re-types the four the
 *  tests invoke. */
export interface FakeHandlers {
	session_start(event: unknown, ctx: TestCtx): Promise<void>;
	session_compact(event: unknown, ctx: TestCtx): Promise<void>;
	before_agent_start(event: BeforeAgentStartEvent, ctx: TestCtx): Promise<void>;
	tool_call(
		event: ToolCallEventLike,
		ctx: TestCtx,
	): Promise<ToolCallResult | undefined>;
}

export interface LoadedExtension {
	h: FakeHandlers;
	tools: Record<string, FakeTool>;
	notes: string[];
	cmds: Record<string, FakeCommand>;
	ctx(cwd: string, trusted?: boolean): TestCtx;
	bash(
		cwd: string,
		command: string,
		timeout?: number,
	): Promise<{ text: string; err: boolean }>;
	section(cwd: string, trusted?: boolean): Promise<string>;
}

export async function load(file: string): Promise<LoadedExtension> {
	const ext = (await import(file)).default;
	const store: Record<string, unknown> = {};
	const tools: Record<string, FakeTool> = {};
	const notes: string[] = [];
	const cmds: Record<string, FakeCommand> = {};
	const h = store as unknown as FakeHandlers;
	ext({
		on: (name: string, fn: unknown) => {
			store[name] = fn;
		},
		registerTool: (tool: FakeTool) => {
			tools[tool.name] = tool;
		},
		registerCommand: (name: string, command: FakeCommand) => {
			cmds[name] = command;
		},
	});
	const ctx = (cwd: string, trusted = true): TestCtx => ({
		cwd,
		hasUI: true,
		isProjectTrusted: () => trusted,
		ui: {
			notify: (message: string) => {
				notes.push(message);
			},
		},
		sessionManager: {
			getSessionId: () => "test",
			getSessionFile: () => undefined,
		},
		model: undefined,
		thinkingLevel: undefined,
	});
	// as pi runs bash: the tool_call handlers first (they may block the call or rewrite its input),
	// then pi's own bash tool, or one an extension registered, with the input as left
	const pkg = process.env.PI_PKG;
	if (!pkg) throw new Error("PI_PKG is set by test/run.sh");
	const piBash: FakeTool = (await import(pkg)).createBashToolDefinition(
		process.cwd(),
	);
	const bash = async (cwd: string, command: string, timeout?: number) => {
		const tool = tools.bash ?? piBash;
		const input: { command: string; timeout?: number } = { command, timeout };
		const blocked = await h.tool_call({ toolName: "bash", input }, ctx(cwd));
		if (blocked?.block) return { text: blocked.reason ?? "blocked", err: true };
		try {
			const r = await tool.execute("id", input, undefined, undefined, ctx(cwd));
			const text = r.content.map((c) => c.text ?? "").join("");
			return { text, err: /Command exited with code [1-9]/.test(text) };
		} catch (e) {
			return { text: String(e instanceof Error ? e.message : e), err: true };
		}
	};
	const section = async (cwd: string, trusted = true) => {
		const ev: BeforeAgentStartEvent = { systemPromptOptions: { sections: {} } };
		await h.before_agent_start(ev, ctx(cwd, trusted));
		return ev.systemPromptOptions.sections.memory ?? "";
	};
	return { h, tools, notes, cmds, ctx, bash, section };
}
