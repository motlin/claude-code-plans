/** One agent of a listing; a row that names no known type or status leaves it out. */
export type AgentListingRow = Partial<Record<"name" | "status" | "type", string>>;

export interface AgentListingSection
{
	title: string;
	/** The header's own number, which can differ from how many rows follow it. */
	count: number;
	rows: AgentListingRow[];
}

/** A ListAgents result as upstream reads it. Its text is raw: whatever draws it masks secrets first. */
export interface AgentListing
{
	sections: AgentListingSection[];
	notes: string[];
	/** The sentence saying nobody else is running, without its parenthesized detail. */
	nothingListed?: string;
}

/** The parts of a call that decide whether its result can be read as a listing. */
export interface AgentListingCall
{
	result?: string | undefined;
	isError?: boolean | undefined;
	stopped?: boolean | undefined;
}

/** A roster section header, "Peer sessions (150):". */
const SECTION_HEADER = /^(\S.*) \((\d+)\):$/;
/** The separator between a roster row's fields. */
const ROW_SEPARATOR = "  \u00B7  ";
/** The id a row's name ends in. */
const NAME_ID = /^(.+) \[(?:[0-9a-f]{6,}|session_\w+|local_[\w-]+)\]$/;
/** A result block saying nobody else is running. */
const NOTHING_LISTED = /^No (?:reachable agents|other session appears)\b/;

/** Upstream `Ua`: every status a row can have, and the tone its cell takes. */
const STATUS_TONES: ReadonlyMap<string, "warning" | "danger" | null> = new Map([
	["running", null],
	["busy", null],
	["waiting", "warning"],
	["waiting on a human", "warning"],
	["requires action", "warning"],
	["idle", null],
	["pending", null],
	["shell", null],
	["completed", null],
	["failed", "danger"],
	["killed", "danger"],
	["offline", null],
	["stopped", null],
	["pane", null],
	["roster", null],
]);
/** Upstream `Wa`: the types a row without a status is searched for. */
const TYPES = new Set(["interactive", "bg", "daemon", "daemon-worker", "cloud session", "cloud", "Remote Control"]);

export function agentStatusTone(status: string): "warning" | "danger" | null
{
	return STATUS_TONES.get(status) ?? null;
}

function parseRow(line: string, nameOf: (id: string) => string | null): AgentListingRow
{
	const [first = "", ...fields] = line.split(ROW_SEPARATOR).map((part) => part.trim());
	const id = NAME_ID.exec(first)?.[1] ?? first;
	const row: AgentListingRow =
	{
		name: nameOf(id) ?? id,
	};
	const statusIndex = fields.findLastIndex((field) => STATUS_TONES.has(field.replaceAll("_", " ")));
	const type = statusIndex === -1 ? fields.find((field) => TYPES.has(field)) : fields[statusIndex - 1];
	if (type !== undefined && !type.startsWith("says it was ")) row.type = type;
	const status = fields[statusIndex];
	if (status !== undefined) row.status = status.replaceAll("_", " ");
	return row;
}

/**
 * Upstream `Ga` (c52b02f3f): a ListAgents result's sections, rows and parenthesized notes; undefined when the text
 * is not a roster upstream can read. `nameOf` gives the description of an agent this session launched.
 */
export function parseAgentListing(result: string, nameOf: (id: string) => string | null): AgentListing | undefined
{
	const listing: AgentListing =
	{
		sections: [],
		notes: [],
	};
	for (const block of result.trim().split(/\n{2,}/))
	{
		const [first = "", ...rest] = block.split("\n");
		const header = SECTION_HEADER.exec(first);
		const lines =
			header === null ? (first.trimStart().startsWith("(") ? [`  ${first.trimStart()}`, ...rest] : null) : rest;
		if (lines === null)
		{
			if (NOTHING_LISTED.test(block)) listing.nothingListed = block.replace(/ \([^()]*\)(?=\.?$)/, "");
			continue;
		}
		const rows: AgentListingRow[] = [];
		for (const line of lines)
		{
			const trimmed = line.trim();
			if (trimmed === "" || !line.startsWith("  ")) return undefined;
			if (/^\(.*\)$/.test(trimmed) && !trimmed.includes(ROW_SEPARATOR)) listing.notes.push(trimmed);
			else if (header === null) return undefined;
			else rows.push(parseRow(trimmed, nameOf));
		}
		if (header !== null)
		{
			listing.sections.push(
				{
					title: header[1] ?? "",
					count: Number(header[2]),
					rows,
				},
			);
		}
	}
	return listing.sections.length > 0 || listing.notes.length > 0 || listing.nothingListed !== undefined
		? listing
		: undefined;
}

/** A completed call's listing; undefined while it runs, when it failed, and when its output is not a roster. */
export function agentListing(
	{result, isError, stopped}: AgentListingCall,
	nameOf: (id: string) => string | null,
): AgentListing | undefined
{
	if (result === undefined || isError === true || stopped === true) return undefined;
	return parseAgentListing(result, nameOf);
}
