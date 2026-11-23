import type {ReactNode} from "react";
import {paramValueText} from "../../lib/param-value-text";
import {CodeTile} from "../code-tile";
import {PlainParamValue} from "./shared";

/** One input row (upstream `sg`'s rows): a worded label, its value, and the language when it draws as code. */
export interface ToolInputRow
{
	label: string;
	value: string;
	/** Highlighted in a code tile (upstream `eb`) under the label. */
	lang?: string | undefined;
}

/** Upstream `ag`: past these totals a would-be code tile falls back to a plain code row. */
const TILE_MAX_CHARS = 100_000;
const TILE_MAX_LINES = 2000;

const ROW_GRID =
	"grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-baseline gap-x-md [@container_(max-width:420px)]:grid-cols-1";

/** Upstream `ab` over the shared row label: a worded label in the muted footnote. */
function RowLabel({label}: {label: string})
{
	return (
		<div data-find-omitted="" className="min-w-0">
			<span className="min-w-0 text-footnote select-text break-words text-muted-as-secondary [unicode-bidi:plaintext]">
				{label}
			</span>
		</div>
	);
}

/** Upstream `ob`: a code-tile row stacks label over tile; any other row is a two-column grid. */
function InputRow({row}: {row: ToolInputRow})
{
	const value = paramValueText(row.value);
	if (row.lang !== undefined && value.length <= TILE_MAX_CHARS && value.split("\n").length <= TILE_MAX_LINES)
	{
		return (
			<div className="flex flex-col gap-xs">
				<RowLabel label={row.label} />
				<div className="p-px">
					<CodeTile code={value} lang={row.lang} />
				</div>
			</div>
		);
	}
	return (
		<div className={ROW_GRID}>
			<RowLabel label={row.label} />
			{row.lang === undefined ? (
				<PlainParamValue value={value} />
			) : (
				<span className="min-w-0 text-code whitespace-pre-wrap break-all">{value}</span>
			)}
		</div>
	);
}

/** Upstream `nb` > `rb`: the input rows in a container-query column. */
export function ToolInputRows({rows}: {rows: readonly ToolInputRow[]})
{
	if (rows.length === 0) return null;
	return (
		<div className="@container text-secondary">
			<div className="flex flex-col gap-0.75">
				{rows.map((row) => (
					<InputRow key={row.label} row={row} />
				))}
			</div>
		</div>
	);
}

/** Upstream `Uy` (cb6930dae, 2026-11-21): an optional hidden rule, then a 6px stack led by the section label. */
export function InputSection({label, rule = false, children}: {label: string; rule?: boolean; children: ReactNode})
{
	return (
		<>
			{rule && <div aria-hidden="true" className="border-t" />}
			<div className="flex flex-col gap-xs">
				<div data-find-omitted="" className="text-body-medium text-primary">
					{label}
				</div>
				{children}
			</div>
		</>
	);
}
