/**
 * Upstream claude.ai/code's title for each built-in tool, as its tool-title lookup
 * reads it (the name's running verb mapped to an imperative title; decoded from
 * .llm/upstream-sync/dumps/tool-title-table-bundle-2026-12-20-cea2eab62.js.txt).
 */
const TOOL_TITLES: ReadonlyMap<string, string> = /* @__PURE__ */ new Map(
	Object.entries(
		{
			Agent: "Run subagent",
			Task: "Run subagent",
			Bash: "Run command",
			BashTool: "Run command",
			PowerShell: "Run PowerShell command",
			SlashCommand: "Run slash command",
			Glob: "Search files",
			Grep: "Search file contents",
			Read: "Read file",
			Edit: "Edit file",
			MultiEdit: "Edit file",
			Write: "Write file",
			NotebookEdit: "Edit notebook",
			LS: "List folder",
			WebFetch: "Fetch web page",
			WebSearch: "Search web",
			EnterPlanMode: "Make a plan",
			ExitPlanMode: "Propose plan",
			AskUserQuestion: "Ask a question",
			TodoWrite: "Update todos",
			TaskCreate: "Add task",
			TaskGet: "Read task",
			TaskUpdate: "Update task",
			TaskList: "List tasks",
			TaskStop: "Stop task",
			KillShell: "Stop task",
			KillBash: "Stop task",
			TaskOutput: "Read task output",
			BashOutput: "Check command output",
			Monitor: "Run and watch a command",
			REPL: "Run code",
			JavaScript: "Run code",
			LSP: "Inspect code",
			Skill: "Run skill",
			Workflow: "Run workflow",
			SwitchModel: "Change session model",
			EnterWorktree: "Create a worktree",
			ExitWorktree: "Leave or delete the worktree",
			SendMessage: "Message an agent",
			ListAgents: "List agents",
			ListPeers: "List agents",
			ReadCloudSession: "Read cloud session transcript",
			SendUserMessage: "Send message",
			SendUserFile: "Send file",
			PushNotification: "Send notification",
			ReadNotifications: "Read notifications",
			FetchInboxMessage: "Read the thread",
			CronCreate: "Schedule prompt",
			CronDelete: "Stop scheduled prompt",
			CronList: "List scheduled prompts",
			ScheduleWakeup: "Schedule check-in",
			Poll: "Wait for results",
			ReportFindings: "Report review findings",
			SendFeedback: "Draft feedback",
			ShareOnboardingGuide: "Share onboarding guide",
			Artifact: "Use artifacts",
			ArtifactComments: "Use artifact comments",
			ArtifactData: "Use artifact data",
			ArtifactCheck: "Check artifact",
			AppifactRepl: "Update an artifact",
			ClaudeDesign: "Use Claude Design",
			memory_list: "Check memory",
			memory_read: "Read memory",
			memory_write: "Update memory",
			ToolSearch: "Load tools",
			RefreshMcpTools: "Refresh tools",
			WaitForMcpServers: "Load connectors",
			ListMcpResourcesTool: "List resources",
			ListMcpResources: "List resources",
			ReadMcpResourceTool: "Read resource",
			ReadMcpResource: "Read resource",
			ReadMcpResourceDirTool: "List resource folder",
			ReadMcpResourceDir: "List resource folder",
			McpTaskShowQuestion: "Offer the task’s question",
			SearchMcpRegistry: "Search connector directory",
			SuggestConnectors: "Suggest connectors",
			ListConnectors: "Check connectors",
			SearchPlugins: "Search plugins",
			ListPlugins: "Check plugins",
			SuggestPluginInstall: "Suggest plugin",
			SearchSkills: "Search skills",
			ListSkills: "Check skills",
			SuggestSkills: "Suggest skills",
			ShowOnboardingRolePicker: "Ask about your role",
			McpTaskCheck: "Check background task",
			SubagentHandback: "Send report",
			StructuredOutput: "Return result",
			EndConversation: "End conversation",
			"enable__mcp__claude-in-chrome": "Check for Claude in Chrome",
			"enable__mcp__remote-devices__Claude_Browser": "Check for the browser",
			"enable__mcp__remote-devices__computer": "Check for your computer",
			request_computer: "Check for your computer",
			DesignSync: "Use Claude Design",
			AgentOutputTool: "Read task output",
			Brief: "Send message",
			RunWorkflow: "Run workflow",
			RemoteTrigger: "Manage scheduled tasks",
		},
	),
);

/**
 * Upstream's tool-name humanizer (shared-170 `jS`, run on built-in and MCP names that
 * no table titles): the last `__` segment of a three-part name, camelCase and
 * `_.-` separators split into words, all-lowercase words kept lowercase, and the
 * first letter capitalized unless the first word is mixed-case ("UnknownTool" ->
 * "Unknown tool", "getIssue" -> "Get issue").
 */
function humanizeToolName(name: string): string
{
	const parts = name.split("__");
	const base = parts.length >= 3 && parts[2] ? parts[2] : name;
	const lowered = /[a-z]/u.test(base) ? base : base.toLowerCase();
	const spaced = /[_.\-\s]/u.test(lowered) ? lowered : lowered.replaceAll(/([a-z0-9])([A-Z])/gu, "$1 $2");
	const words = spaced.split(/[_.\-\s]+/u).filter((word) => word !== "");
	const [first] = words;
	if (first === undefined) return base;
	const hasInnerCapital = (word: string) => /[A-Z]/u.test(word.slice(1));
	const joined = words.map((word) => (hasInnerCapital(word) ? word : word.toLowerCase())).join(" ");
	return hasInnerCapital(first) ? joined : joined.charAt(0).toUpperCase() + joined.slice(1);
}

/** Upstream's humanizer with underscores and colons as separators and "git hub" respelled "GitHub". */
function humanizeTitle(name: string): string
{
	return humanizeToolName(name.replaceAll(/_+|:/g, "_")).replaceAll(/\bgit hub\b/gi, "GitHub");
}

/**
 * Upstream's `Q`: a spaced name kept, otherwise humanized and lowercased at its first
 * letter unless that word is mixed-case ("get_issue" -> "get issue", "GitHub_sync"
 * -> "GitHub sync").
 */
export function toolPhrase(name: string): string
{
	if (/\s/.test(name)) return name;
	const humanized = humanizeTitle(name);
	return /^\S+\p{Lu}/u.test(humanized) ? humanized : humanized.charAt(0).toLowerCase() + humanized.slice(1);
}

/**
 * Upstream's MCP tool phrase without a connector registry (c1a5b3774 `et` -> `Q`):
 * "server: tool", the server kept as named (upstream reads "claude-in-chrome:
 * computer") minus a `plugin_<pkg>_` prefix, and the tool as a `toolPhrase`
 * with a repeat of the server prefix dropped.
 */
export function mcpToolLabel(name: string): string
{
	const [server = "", ...toolParts] = name.slice("mcp__".length).split("__");
	const serverName = server.startsWith("plugin_") ? (server.split("_").at(-1) ?? server) : server;
	const tool = toolPhrase(toolParts.join("__"));
	const prefix = `${serverName}: `;
	return (
		prefix +
		(tool.length > prefix.length && tool.toLowerCase().startsWith(prefix.toLowerCase())
			? tool.slice(prefix.length)
			: tool)
	);
}

/**
 * A tool's upstream title in the ToolSearch meta (c52b02f3f `xa`): the title table
 * ("Leave or delete the worktree" for ExitWorktree), the "server: tool" phrase for
 * an MCP name, the humanizer for any other plain name ("Unknown tool"), and for a
 * dotted or spaced name the text after its last colon humanized.
 *
 * Upstream's registry-gated branches ("Claude in Chrome" / "Use the browser" /
 * "{device}: {tool}") need a served connector or a cloud browser, which a local
 * session never has, so they fall through to the phrase like upstream's. Decoded
 * from .llm/upstream-sync/dumps/tool-title-mcp-humanizer-2026-12-20-excerpts.js.txt.
 */
function toolTitle(name: string): string
{
	const title = TOOL_TITLES.get(name);
	if (title !== undefined) return title;
	if (name.startsWith("mcp__")) return mcpToolLabel(name);
	if (/^[\w-]+$/.test(name)) return humanizeTitle(name);
	const colon = name.lastIndexOf(":");
	return colon > 0 ? `${name.slice(0, colon)}: ${toolPhrase(name.slice(colon + 1))}` : name;
}

/** Upstream's list of tool titles: each name titled, repeats dropped, joined with commas. */
export function toolTitleList(names: readonly string[]): string
{
	return [...new Set(names.map(toolTitle))].join(", ");
}
