import {useContext} from "react";

import {agentListing, agentStatusTone, type AgentListing} from "../../lib/agent-listing";
import {maskSecrets} from "../../lib/secret-mask";
import {allowsMarkdownBody} from "../../lib/tool-body-kind";
import {resolveToolOutput} from "../../lib/tool-output-resolve";
import {revealSpoofing} from "../../lib/visible-text";
import {AgentNameContext} from "../agent-name-context";
import {Icon} from "../ui/icon";
import {FallbackRenderer} from "./fallback-renderer";
import {ListingTable, type ListingColumn} from "./listing-table";
import {ToolBodyCopyButton} from "./shared";
import {TOOL_OUTPUT_CLAMP, TOOL_OUTPUT_MASK, TOOL_OUTPUT_REGION} from "./tool-output-region";
import {useToolOutputScroll} from "./tool-output-scroll";
import {ToolOutputSection} from "./tool-output-section";
import type {ToolRendererProps} from "./types";

const TONE_CLASS =
{
	warning: " text-warning",
	danger: " text-danger",
};

/** Upstream `g0`: a status word, led by a Warning icon when it has a tone. */
function StatusCell({value}: {value: string})
{
	const tone = agentStatusTone(value);
	return (
		<span
			data-tone={tone ?? undefined}
			className={`flex min-w-0 items-center gap-xs${tone === null ? "" : TONE_CLASS[tone]}`}
		>
			{tone !== null && <Icon name="Warning" size="sm" className="shrink-0" />}
			<span className="block overflow-hidden text-ellipsis" title={value}>
				{value}
			</span>
		</span>
	);
}

const COLUMNS: ReadonlyArray<ListingColumn<"name" | "status" | "type">> = [
	{
		key: "name",
		header: "Name",
	},
	{
		key: "status",
		header: "Status",
		width: "w-48",
		Cell: StatusCell,
	},
	{
		key: "type",
		header: "Type",
		width: "w-36",
		optional: true,
	},
];

function clean(text: string): string
{
	return revealSpoofing(maskSecrets(text));
}

/** Upstream `Ci`: every section in one Agents table, then the notes as footnotes. */
function AgentListingBody({listing}: {listing: AgentListing})
{
	const {sections, notes, nothingListed} = listing;
	const hasTable = sections.length > 0;
	const footnotes = nothingListed === undefined ? notes : [...notes, nothingListed];
	return (
		<div className="flex min-w-0 flex-col gap-sm">
			{hasTable && (
				<ListingTable
					label="Agents"
					columns={COLUMNS}
					groups={sections.map(({title, count, rows}) => (
					{
						heading: (
							<>
								{title === "Peer sessions" ? "Other sessions" : clean(title)}{" "}
								<span className="text-secondary tabular-nums">{count}</span>
							</>
						),
						rows: rows.map((row) => (
						{
							...row,
							...(row.name !== undefined &&
							{
								name: clean(row.name),
							}),
							...(row.type !== undefined &&
							{
								type: clean(row.type),
							}),
						})),
					}))}
				/>
			)}
			{footnotes.map((note, index) => (
				<p
					key={index}
					className={`text-footnote text-secondary whitespace-pre-wrap break-words${hasTable ? " px-md" : ""}`}
				>
					{clean(note)}
				</p>
			))}
		</div>
	);
}

/** A ListAgents or ListPeers result as upstream's Agents table; the generic body when it can't be read as one. */
export function ListAgentsRenderer({toolCall, verbose = false}: ToolRendererProps)
{
	const nameOf = useContext(AgentNameContext);
	const scroll = useToolOutputScroll("listing");
	const listing = agentListing(toolCall, nameOf);
	const {name, result, outputShape} = toolCall;
	if (listing === undefined || result === undefined) return <FallbackRenderer toolCall={toolCall} />;
	return (
		<div className="flex w-full min-w-0">
			<div className="flex-1 min-w-0 flex flex-col justify-center gap-md text-body">
				<div
					{...TOOL_OUTPUT_REGION}
					{...scroll}
					className={`${TOOL_OUTPUT_CLAMP} flex flex-col gap-md`}
					style={TOOL_OUTPUT_MASK}
				>
					<div className="flex flex-col gap-xs">
						<AgentListingBody listing={listing} />
					</div>
				</div>
				{verbose && (
					<div className="flex flex-col gap-md text-secondary whitespace-pre-wrap break-words">
						<ToolOutputSection
							output={resolveToolOutput(
								outputShape ??
								{
									body: result,
								},
								{
									allowMarkdown: allowsMarkdownBody(name),
								},
							)}
							label="Output"
						/>
					</div>
				)}
			</div>
			<ToolBodyCopyButton text={result} />
		</div>
	);
}
