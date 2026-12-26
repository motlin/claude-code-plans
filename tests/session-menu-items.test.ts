import {describe, expect, it} from "vite-plus/test";

import
{
	getBulkSessionMenuItems,
	getSessionMenuItems,
	SessionMenuItemIdSchema,
	sessionMenuReadState,
	type SessionMenuCapability,
	type SessionMenuSession,
} from "../src/lib/session-menu-items";

const ALL: ReadonlySet<SessionMenuCapability> = new Set<SessionMenuCapability>([
	"openLiveTerminal",
	"openPr",
	"pin",
	"readState",
	"ackAwaiting",
	"rename",
	"copyLink",
	"fork",
	"archive",
	"openTerminal",
	"openVsCode",
	"openFinder",
	"openClaudeAi",
]);

const LOCAL: ReadonlySet<SessionMenuCapability> = new Set<SessionMenuCapability>([
	"openLiveTerminal",
	"pin",
	"readState",
	"copyLink",
]);

function session(overrides: Partial<SessionMenuSession> = {}): SessionMenuSession
{
	return {
		title: "Fix the flaky test",
		pinned: false,
		readState: "read",
		archived: false,
		prUrl: null,
		hasLiveTerminal: false,
		forkDisabledReason: null,
		cwd: null,
		bridgeSessionId: null,
		unread: false,
		...overrides,
	};
}

const SEPARATOR =
{
	kind: "separator",
} as const;

describe("getSessionMenuItems", () =>
{
	it("lists a read row in upstream order", () =>
	{
		expect(
			getSessionMenuItems(
				session(),
				ALL,
				{
					surface: "row",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "pin",
				label: "Pin",
				accelerator: "p",
			},
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
				accelerator: "u",
			},
			{
				kind: "item",
				id: "rename",
				label: "Rename",
				accelerator: "r",
			},
			{
				kind: "item",
				id: "fork",
				label: "Fork",
				accelerator: "f",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
				accelerator: "c",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "archive",
				label: "Archive",
				accelerator: "a",
			},
		]);
	});

	it.each([
		[false, "Hide nested sessions"],
		[true, "Show nested sessions"],
	])("ends the row's edit group with the nested toggle after Fork on a family head (hidden: %s)", (hidden, label) =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						nestedSessions:
						{
							hidden,
						},
					},
				),
				ALL,
				{
					surface: "row",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "pin",
				label: "Pin",
				accelerator: "p",
			},
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
				accelerator: "u",
			},
			{
				kind: "item",
				id: "rename",
				label: "Rename",
				accelerator: "r",
			},
			{
				kind: "item",
				id: "fork",
				label: "Fork",
				accelerator: "f",
			},
			{
				kind: "item",
				id: "toggle-nested-sessions",
				label,
			},
			SEPARATOR,
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
				accelerator: "c",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "archive",
				label: "Archive",
				accelerator: "a",
			},
		]);
	});

	it.each(["header", "palette", "palette-card"] as const)("keeps the nested toggle off the %s surface", (surface) =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						nestedSessions:
						{
							hidden: false,
						},
					},
				),
				ALL,
				{
					surface,
				},
			).filter((entry) => entry.kind === "item" && entry.id === "toggle-nested-sessions"),
		).toEqual([]);
	});

	it("offers Mark as read and Unpin for an unread pinned row", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						readState: "unread",
						pinned: true,
					},
				),
				LOCAL,
				{
					surface: "row",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "unpin",
				label: "Unpin",
				accelerator: "p",
			},
			{
				kind: "item",
				id: "mark-read",
				label: "Mark as read",
				accelerator: "u",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
				accelerator: "c",
			},
		]);
	});

	const REASON = "This session is still working or needs your input.";

	it("puts a disabled read toggle with no shortcut before Mark as completed on a waiting row, as upstream", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						readState: "awaiting",
					},
				),
				ALL,
				{
					surface: "row",
				},
			).slice(0, 3),
		).toStrictEqual([
			{
				kind: "item",
				id: "pin",
				label: "Pin",
				accelerator: "p",
			},
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
				disabled: true,
				disabledReason: REASON,
			},
			{
				kind: "item",
				id: "mark-completed",
				label: "Mark as completed",
				accelerator: "u",
			},
		]);
	});

	it("gives the disabled toggle u and hides Mark as completed while this tab holds the waiting row's approval live", () =>
	{
		const readState = (liveApproval: boolean) =>
			getSessionMenuItems(
				session(
					{
						readState: "awaiting",
						unread: true,
						liveApproval,
					},
				),
				ALL,
				{
					surface: "row",
				},
			).filter((entry) => entry.kind === "item" && entry.id.startsWith("mark-"));
		expect(
			{
				live: readState(true),
				notLive: readState(false),
			},
		).toStrictEqual(
			{
				live: [
					{
						kind: "item",
						id: "mark-read",
						label: "Mark as read",
						accelerator: "u",
						disabled: true,
						disabledReason: REASON,
					},
				],
				notLive: [
					{
						kind: "item",
						id: "mark-read",
						label: "Mark as read",
						disabled: true,
						disabledReason: REASON,
					},
					{
						kind: "item",
						id: "mark-completed",
						label: "Mark as completed",
						accelerator: "u",
					},
				],
			},
		);
	});

	it("keeps the disabled toggle with u on a waiting row when the acknowledgement is not wired", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						readState: "awaiting",
					},
				),
				LOCAL,
				{
					surface: "row",
				},
			),
		).toStrictEqual([
			{
				kind: "item",
				id: "pin",
				label: "Pin",
				accelerator: "p",
			},
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
				accelerator: "u",
				disabled: true,
				disabledReason: REASON,
			},
			SEPARATOR,
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
				accelerator: "c",
			},
		]);
	});

	it("offers a failed row its read toggle with u, then Mark as completed with no shortcut, as upstream's St", () =>
	{
		const readItems = (
			overrides: Partial<SessionMenuSession>,
			capabilities = ALL,
			surface: "row" | "palette-card" = "row",
		) =>
			getSessionMenuItems(
				session(overrides),
				capabilities,
				{
					surface,
				},
			).filter((entry) => entry.kind === "item" && entry.id.startsWith("mark-"));
		expect(
			{
				read: readItems(
					{
						readState: "read",
						failed: true,
					},
				),
				unread: readItems(
					{
						readState: "unread",
						failed: true,
					},
				),
				archived: readItems(
					{
						readState: "read",
						failed: true,
						archived: true,
					},
				),
				liveApproval: readItems(
					{
						readState: "read",
						failed: true,
						liveApproval: true,
					},
				),
				notWired: readItems(
					{
						readState: "read",
						failed: true,
					},
					LOCAL,
				),
				card: readItems(
					{
						readState: "read",
						failed: true,
					},
					ALL,
					"palette-card",
				),
			},
		).toStrictEqual(
			{
				read: [
					{
						kind: "item",
						id: "mark-unread",
						label: "Mark as unread",
						accelerator: "u",
					},
					{
						kind: "item",
						id: "mark-completed",
						label: "Mark as completed",
					},
				],
				unread: [
					{
						kind: "item",
						id: "mark-read",
						label: "Mark as read",
						accelerator: "u",
					},
					{
						kind: "item",
						id: "mark-completed",
						label: "Mark as completed",
					},
				],
				archived: [
					{
						kind: "item",
						id: "mark-unread",
						label: "Mark as unread",
						accelerator: "u",
					},
				],
				liveApproval: [
					{
						kind: "item",
						id: "mark-unread",
						label: "Mark as unread",
						accelerator: "u",
					},
				],
				notWired: [
					{
						kind: "item",
						id: "mark-unread",
						label: "Mark as unread",
						accelerator: "u",
					},
				],
				card: [
					{
						kind: "item",
						id: "mark-unread",
						label: "Mark as unread",
					},
					{
						kind: "item",
						id: "mark-completed",
						label: "Mark as completed",
					},
				],
			},
		);
	});

	it("disables the read toggle on a working row, keeping u and following unseen, as upstream", () =>
	{
		const readItems = (unread: boolean) =>
			getSessionMenuItems(
				session(
					{
						readState: "working",
						unread,
					},
				),
				LOCAL,
				{
					surface: "row",
				},
			);
		expect(
			{
				read: readItems(false),
				unread: readItems(true),
			},
		).toStrictEqual(
			{
				read: [
					{
						kind: "item",
						id: "pin",
						label: "Pin",
						accelerator: "p",
					},
					{
						kind: "item",
						id: "mark-unread",
						label: "Mark as unread",
						accelerator: "u",
						disabled: true,
						disabledReason: REASON,
					},
					SEPARATOR,
					{
						kind: "item",
						id: "copy-link",
						label: "Copy link",
						accelerator: "c",
					},
				],
				unread: [
					{
						kind: "item",
						id: "pin",
						label: "Pin",
						accelerator: "p",
					},
					{
						kind: "item",
						id: "mark-read",
						label: "Mark as read",
						accelerator: "u",
						disabled: true,
						disabledReason: REASON,
					},
					SEPARATOR,
					{
						kind: "item",
						id: "copy-link",
						label: "Copy link",
						accelerator: "c",
					},
				],
			},
		);
	});

	it("leaves the read toggle off the palette card while the row is in progress, as upstream's dt", () =>
	{
		const card = (readState: "working" | "awaiting") =>
			getSessionMenuItems(
				session(
					{
						readState,
					},
				),
				ALL,
				{
					surface: "palette-card",
				},
			).filter((entry) => entry.kind === "item" && entry.id.startsWith("mark-"));
		expect(
			{
				working: card("working"),
				awaiting: card("awaiting"),
			},
		).toStrictEqual(
			{
				working: [],
				awaiting: [
					{
						kind: "item",
						id: "mark-completed",
						label: "Mark as completed",
					},
				],
			},
		);
	});

	it("shows Open PR when the session has a PR and no Open in submenu", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						prUrl: "https://github.com/o/r/pull/7",
					},
				),
				ALL,
				{
					surface: "row",
				},
			).slice(0, 3),
		).toEqual([
			{
				kind: "item",
				id: "open-pr",
				label: "Open PR",
				accelerator: "g",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "pin",
				label: "Pin",
				accelerator: "p",
			},
		]);
	});

	it("omits Open PR without a PR", () =>
	{
		const ids = getSessionMenuItems(
			session(),
			ALL,
			{
				surface: "row",
			},
		).map((item) => (item.kind === "item" ? item.id : "|"));
		expect(ids).toEqual(["pin", "mark-unread", "rename", "fork", "|", "copy-link", "|", "archive"]);
	});

	it("puts the live terminal in Open in when a herdr pane is live", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						hasLiveTerminal: true,
						prUrl: "https://github.com/o/r/pull/7",
					},
				),
				LOCAL,
				{
					surface: "row",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "open-in",
				label: "Open in",
				submenu: [
					{
						kind: "item",
						id: "open-live-terminal",
						label: "Live terminal",
						accelerator: "1",
					},
				],
			},
			SEPARATOR,
			{
				kind: "item",
				id: "pin",
				label: "Pin",
				accelerator: "p",
			},
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
				accelerator: "u",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
				accelerator: "c",
			},
		]);
	});

	it.each(["header", "row"] as const)(
		"orders the %s Open in submenu editors first and the file manager last, as upstream does",
		(surface) =>
		{
			const [openIn] = getSessionMenuItems(
				session(
					{
						hasLiveTerminal: true,
						cwd: "/Users/alice/projects/alpha",
						bridgeSessionId: "cse_alice_100",
					},
				),
				ALL,
				{
					surface,
				},
			);
			expect(openIn).toEqual(
				{
					kind: "item",
					id: "open-in",
					label: "Open in",
					submenu: [
						{
							kind: "item",
							id: "open-vscode",
							label: "VS Code",
							accelerator: "1",
						},
						{
							kind: "item",
							id: "open-terminal",
							label: "Terminal",
							accelerator: "2",
						},
						{
							kind: "item",
							id: "open-live-terminal",
							label: "Live terminal",
							accelerator: "3",
						},
						{
							kind: "item",
							id: "open-claude-ai",
							label: "claude.ai",
							accelerator: "4",
						},
						{
							kind: "item",
							id: "open-finder",
							label: "Finder",
							accelerator: "5",
						},
					],
				},
			);
		},
	);

	it("offers Unarchive for an archived session", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						archived: true,
					},
				),
				ALL,
				{
					surface: "row",
				},
			).at(-1),
		).toEqual(
			{
				kind: "item",
				id: "unarchive",
				label: "Unarchive",
				accelerator: "a",
			},
		);
	});

	it("leaves Unarchive to the composer note in the header of an archived session, as upstream", () =>
	{
		const ids = (surface: "header" | "row") =>
			getSessionMenuItems(
				session(
					{
						archived: true,
						hasLiveTerminal: true,
					},
				),
				ALL,
				{
					surface,
				},
			).flatMap((entry) => (entry.kind === "item" ? [entry.id] : ["|"]));
		expect(
			{
				header: ids("header"),
				row: ids("row"),
			},
		).toEqual(
			{
				header: ["open-in", "|", "rename", "fork", "|", "copy-link"],
				row: ["open-in", "|", "pin", "mark-unread", "rename", "fork", "|", "copy-link", "|", "unarchive"],
			},
		);
	});

	it("disables Fork with its reason", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						forkDisabledReason: "Session file is still being written",
					},
				),
				ALL,
				{
					surface: "row",
				},
			).find((item) => item.kind === "item" && item.id === "fork"),
		).toEqual(
			{
				kind: "item",
				id: "fork",
				label: "Fork",
				accelerator: "f",
				disabled: true,
				disabledReason: "Session file is still being written",
			},
		);
	});

	it("never offers Share or Delete", () =>
	{
		const cloudOrDestructive: ReadonlySet<string> = new Set(["share", "delete"]);
		expect(SessionMenuItemIdSchema.options.filter((id) => cloudOrDestructive.has(id))).toEqual([]);
	});

	it("drops Pin and read state from the header menu and orders Rename, Fork, then Copy link in its own group, as upstream", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						hasLiveTerminal: true,
						readState: "unread",
					},
				),
				ALL,
				{
					surface: "header",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "open-in",
				label: "Open in",
				submenu: [
					{
						kind: "item",
						id: "open-live-terminal",
						label: "Live terminal",
						accelerator: "1",
					},
				],
			},
			SEPARATOR,
			{
				kind: "item",
				id: "rename",
				label: "Rename",
				accelerator: "r",
			},
			{
				kind: "item",
				id: "fork",
				label: "Fork",
				accelerator: "f",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
				accelerator: "c",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "archive",
				label: "Archive",
				accelerator: "a",
			},
		]);
	});

	it("puts upstream's Output style ▸ after Transcript view ▸ in the header settings group", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						transcriptView:
						{
							mode: "normal",
							defaultMode: "normal",
							hasThinking: false,
						},
						outputStyles:
						{
							items: [
								{
									name: "default",
									label: "Default",
									checked: true,
								},
								{
									name: "Learning",
									label: "Learning",
									checked: false,
								},
							],
							canCreate: true,
						},
					},
				),
				new Set<SessionMenuCapability>(["archive"]),
				{
					surface: "header",
				},
			),
		).toStrictEqual([
			{
				kind: "item",
				id: "transcript-view",
				label: "Transcript view",
				submenu: [
					{
						kind: "item",
						id: "transcript-mode",
						label: "Normal",
						transcriptMode: "normal",
						checked: true,
					},
					{
						kind: "item",
						id: "transcript-mode",
						label: "Focus",
						transcriptMode: "focus",
						checked: false,
					},
					{
						kind: "item",
						id: "transcript-mode",
						label: "Verbose",
						transcriptMode: "verbose",
						checked: false,
					},
				],
			},
			{
				kind: "item",
				id: "terminal-view",
				label: "Terminal view",
			},
			{
				kind: "item",
				id: "output-style",
				label: "Output style",
				submenu: [
					{
						kind: "item",
						id: "output-style-option",
						label: "Default",
						outputStyle: "default",
						checked: true,
					},
					{
						kind: "item",
						id: "output-style-option",
						label: "Learning",
						outputStyle: "Learning",
						checked: false,
					},
					SEPARATOR,
					{
						kind: "item",
						id: "new-output-style",
						label: "New style…",
					},
				],
			},
			SEPARATOR,
			{
				kind: "item",
				id: "archive",
				label: "Archive",
				accelerator: "a",
			},
		]);
	});

	it("offers only New style… without styles, nothing without either, and never off the header", () =>
	{
		const entries = (outputStyles: NonNullable<SessionMenuSession["outputStyles"]>, surface: "header" | "row") =>
			getSessionMenuItems(
				session(
					{
						outputStyles,
					},
				),
				new Set<SessionMenuCapability>(),
				{
					surface,
				},
			);
		expect(
			{
				createOnly: entries(
					{
						items: undefined,
						canCreate: true,
					},
					"header",
				),
				neither: entries(
					{
						items: [],
						canCreate: false,
					},
					"header",
				),
				row: entries(
					{
						items: undefined,
						canCreate: true,
					},
					"row",
				),
			},
		).toStrictEqual(
			{
				createOnly: [
					{
						kind: "item",
						id: "output-style",
						label: "Output style",
						submenu: [
							{
								kind: "item",
								id: "new-output-style",
								label: "New style…",
							},
						],
					},
				],
				neither: [],
				row: [],
			},
		);
	});

	it("ends the organize block with Detach to top level for an unarchived detachable session", () =>
	{
		const organize = (overrides: Partial<SessionMenuSession>, surface: "header" | "row") =>
			getSessionMenuItems(
				session(
					{
						customGroup:
						{
							groups: [],
							current: null,
						},
						...overrides,
					},
				),
				new Set<SessionMenuCapability>(["customGroups"]),
				{
					surface,
				},
			);
		const moveToSection =
		{
			kind: "item",
			id: "move-to-group",
			label: "Move to section",
			submenu: [
				{
					kind: "item",
					id: "new-group",
					label: "New section",
					accelerator: "1",
				},
			],
		};
		const detach =
		{
			kind: "item",
			id: "detach",
			label: "Detach to top level",
		};
		const detachable =
		{
			detachable: true,
		};
		const archived =
		{
			detachable: true,
			archived: true,
		};
		expect(
			{
				row: organize(detachable, "row"),
				header: organize(detachable, "header"),
				archivedRow: organize(archived, "row"),
				archivedHeader: organize(archived, "header"),
				flatRow: organize({}, "row"),
				flatHeader: organize({}, "header"),
			},
		).toStrictEqual(
			{
				row: [moveToSection, detach],
				header: [detach],
				archivedRow: [moveToSection],
				archivedHeader: [],
				flatRow: [moveToSection],
				flatHeader: [],
			},
		);
	});

	it("adds Move up and Move down in their own block for a pinned row mid-list", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						pinned: true,
						pinPosition:
						{
							index: 1,
							count: 3,
						},
					},
				),
				LOCAL,
				{
					surface: "row",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "move-up",
				label: "Move up",
			},
			{
				kind: "item",
				id: "move-down",
				label: "Move down",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "unpin",
				label: "Unpin",
				accelerator: "p",
			},
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
				accelerator: "u",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
				accelerator: "c",
			},
		]);
	});

	it("omits Move up for the first pin and Move down for the last", () =>
	{
		const ids = (index: number) =>
			getSessionMenuItems(
				session(
					{
						pinned: true,
						pinPosition:
						{
							index,
							count: 3,
						},
					},
				),
				LOCAL,
				{
					surface: "row",
				},
			).flatMap((entry) => (entry.kind === "item" ? [entry.id] : ["|"]));
		expect(
			{
				first: ids(0),
				last: ids(2),
			},
		).toEqual(
			{
				first: ["move-down", "|", "unpin", "mark-unread", "|", "copy-link"],
				last: ["move-up", "|", "unpin", "mark-unread", "|", "copy-link"],
			},
		);
	});

	it("offers no reordering for a single pin", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						pinned: true,
						pinPosition:
						{
							index: 0,
							count: 1,
						},
					},
				),
				LOCAL,
				{
					surface: "row",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "unpin",
				label: "Unpin",
				accelerator: "p",
			},
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
				accelerator: "u",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
				accelerator: "c",
			},
		]);
	});

	it("keeps Move up and Move down out of the header and palette surfaces", () =>
	{
		const pinnedMid = session(
			{
				pinned: true,
				pinPosition:
				{
					index: 1,
					count: 3,
				},
			},
		);
		const ids = (surface: "header" | "palette" | "palette-card") =>
			getSessionMenuItems(
				pinnedMid,
				LOCAL,
				{
					surface,
				},
			).flatMap((entry) => (entry.kind === "item" ? [entry.id] : ["|"]));
		expect(
			{
				header: ids("header"),
				palette: ids("palette"),
				card: ids("palette-card"),
			},
		).toEqual(
			{
				header: ["copy-link"],
				palette: ["unpin", "copy-link"],
				card: ["copy-link", "unpin", "mark-unread"],
			},
		);
	});

	it("lists the palette row-actions card items unnumbered in upstream card order", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						hasLiveTerminal: true,
					},
				),
				ALL,
				{
					surface: "palette-card",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
			},
			{
				kind: "item",
				id: "pin",
				label: "Pin",
			},
			{
				kind: "item",
				id: "rename",
				label: "Rename",
			},
			{
				kind: "item",
				id: "archive",
				label: "Archive",
			},
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
			},
		]);
	});

	it("offers local palette card items for a pinned unread session", () =>
	{
		expect(
			getSessionMenuItems(
				session(
					{
						pinned: true,
						readState: "unread",
					},
				),
				LOCAL,
				{
					surface: "palette-card",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link",
			},
			{
				kind: "item",
				id: "unpin",
				label: "Unpin",
			},
			{
				kind: "item",
				id: "mark-read",
				label: "Mark as read",
			},
		]);
	});

	it("names the session in flat palette commands, truncated to 39 characters", () =>
	{
		const title = "A very long session title that keeps going on";
		expect(
			getSessionMenuItems(
				session(
					{
						title,
						hasLiveTerminal: true,
						pinned: true,
						detachable: true,
					},
				),
				ALL,
				{
					surface: "palette",
				},
			),
		).toEqual([
			{
				kind: "item",
				id: "unpin",
				label: "Unpin “A very long session title that keeps go…”",
			},
			{
				kind: "item",
				id: "rename",
				label: "Rename “A very long session title that keeps go…”",
			},
			{
				kind: "item",
				id: "copy-link",
				label: "Copy link to “A very long session title that keeps go…”",
			},
			{
				kind: "item",
				id: "fork",
				label: "Fork “A very long session title that keeps go…”",
			},
			{
				kind: "item",
				id: "detach",
				label: "Detach “A very long session title that keeps go…” to top level",
			},
			{
				kind: "item",
				id: "archive",
				label: "Archive “A very long session title that keeps go…”",
			},
		]);
	});
});

describe("sessionMenuReadState", () =>
{
	it("reads an errored blocked row as read or unread, not awaiting, as upstream's failed rows", () =>
	{
		expect([
			sessionMenuReadState(
				"blocked",
				true,
				{
					unseenError: true,
				},
			),
			sessionMenuReadState(
				"blocked",
				false,
				{
					unseenError: true,
				},
			),
			sessionMenuReadState("blocked", true),
			sessionMenuReadState(
				"blocked",
				false,
				{
					unseenError: false,
				},
			),
			sessionMenuReadState(
				"working",
				true,
				{
					unseenError: true,
				},
			),
		]).toStrictEqual(["unread", "read", "awaiting", "awaiting", "working"]);
	});

	it("never reads an archived row as in progress, as upstream's !archived gate", () =>
	{
		expect(
			(["working", "blocked"] as const).flatMap((bucket) =>
				[false, true].map((unseen) =>
					sessionMenuReadState(
						bucket,
						unseen,
						{
							archived: true,
						},
					),
				),
			),
		).toStrictEqual(["read", "unread", "read", "unread"]);
	});
});

describe("getBulkSessionMenuItems", () =>
{
	const GROUPS = [
		{
			id: "cg-a",
			name: "Alpha",
		},
		{
			id: "cg-b",
			name: "Beta",
		},
	];

	it("offers Mark as unread, Move {count} to group and Archive, never Delete", () =>
	{
		expect(
			getBulkSessionMenuItems(
				{
					count: 3,
					allUnread: false,
					anyUnarchived: true,
					customGroup:
					{
						groups: GROUPS,
						current: null,
						anyGrouped: false,
					},
				},
			),
		).toStrictEqual([
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
				accelerator: "u",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "move-to-group",
				label: "Move 3 to section",
				submenu: [
					{
						kind: "item",
						id: "move-to-custom-group",
						label: "Alpha",
						groupId: "cg-a",
						checked: false,
						accelerator: "1",
					},
					{
						kind: "item",
						id: "move-to-custom-group",
						label: "Beta",
						groupId: "cg-b",
						checked: false,
						accelerator: "2",
					},
					SEPARATOR,
					{
						kind: "item",
						id: "new-group",
						label: "New section",
						accelerator: "3",
					},
				],
			},
			SEPARATOR,
			{
				kind: "item",
				id: "archive",
				label: "Archive",
				accelerator: "a",
			},
		]);
	});

	it("checks the shared group, offers Ungrouped, Mark as read when all unread, and no Archive when all archived", () =>
	{
		expect(
			getBulkSessionMenuItems(
				{
					count: 2,
					allUnread: true,
					anyUnarchived: false,
					customGroup:
					{
						groups: [GROUPS[1]!],
						current: "cg-b",
						anyGrouped: true,
					},
				},
			),
		).toStrictEqual([
			{
				kind: "item",
				id: "mark-read",
				label: "Mark as read",
				accelerator: "u",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "move-to-group",
				label: "Move 2 to section",
				submenu: [
					{
						kind: "item",
						id: "move-to-custom-group",
						label: "Beta",
						groupId: "cg-b",
						checked: true,
						accelerator: "1",
					},
					SEPARATOR,
					{
						kind: "item",
						id: "ungroup",
						label: "Remove from Beta",
						checked: false,
						accelerator: "2",
					},
					{
						kind: "item",
						id: "new-group",
						label: "New section",
						accelerator: "3",
					},
				],
			},
		]);
	});

	it("leaves Move to group out without custom groups", () =>
	{
		expect(
			getBulkSessionMenuItems(
				{
					count: 2,
					allUnread: false,
					anyUnarchived: true,
				},
			),
		).toStrictEqual([
			{
				kind: "item",
				id: "mark-unread",
				label: "Mark as unread",
				accelerator: "u",
			},
			SEPARATOR,
			{
				kind: "item",
				id: "archive",
				label: "Archive",
				accelerator: "a",
			},
		]);
	});
});
