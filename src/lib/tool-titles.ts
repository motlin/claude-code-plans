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
 * A tool's upstream title ("Leave or delete the worktree" for ExitWorktree), or its
 * raw name when upstream's table has none.
 */
function toolTitle(name: string): string
{
	return TOOL_TITLES.get(name) ?? name;
}

/** Upstream's list of tool titles: each name titled, repeats dropped, joined with commas. */
export function toolTitleList(names: readonly string[]): string
{
	return [...new Set(names.map(toolTitle))].join(", ");
}
