import type {ComponentType, ReactNode} from "react";

type ListingRow<Key extends string> = Partial<Record<Key, string>>;

export interface ListingColumn<Key extends string>
{
	key: Key;
	header: string;
	/** The column's width class; the column without one takes the rest. */
	width?: string;
	/** Hidden in a container under 28rem, where its value moves to a second line under the first column's. */
	optional?: boolean;
	/** Draws the value in place of plain text, and names it itself, so the cell gets no `title`. */
	Cell?: ComponentType<
	{
		value: string;
	}>;
}

export interface ListingGroup<Key extends string>
{
	heading?: ReactNode;
	rows: ReadonlyArray<ListingRow<Key>>;
}

const HEAD_CELL_CLASS = "h-control truncate px-md text-footnote font-medium text-secondary";
const OPTIONAL_CLASS = "hidden @md:table-cell";

function classes(...names: Array<string | false | undefined>): string
{
	return names.filter(Boolean).join(" ");
}

function ListingValue<Key extends string>({row, column}: {row: ListingRow<Key>; column: ListingColumn<Key>})
{
	const value = row[column.key];
	if (value === undefined) return null;
	return column.Cell === undefined ? value : <column.Cell value={value} />;
}

/**
 * Upstream `CC` (shared-909): a list-type tool result as a fixed cds Table, one body per group under its heading
 * row. A column no row has a value for is left out, unless there are no rows at all.
 */
export function ListingTable<Key extends string>({
	label,
	columns,
	groups,
}: {
	label: string;
	columns: ReadonlyArray<ListingColumn<Key>>;
	groups: ReadonlyArray<ListingGroup<Key>>;
})
{
	const rows = groups.flatMap((group) => group.rows);
	const shown = columns.filter(({key}) => rows.length === 0 || rows.some((row) => row[key] !== undefined));
	const optional = shown.filter((column) => column.optional === true);
	return (
		<div className="@container">
			<table
				data-cds="Table"
				aria-label={label}
				className="w-full border-separate border-spacing-0 whitespace-nowrap font-sans text-body font-normal text-primary table-fixed"
			>
				<thead data-cds-divider="border" className="cds-table-head">
					<tr data-find-omitted="">
						{shown.map((column) => (
							<th
								key={column.key}
								scope="col"
								data-cds-th=""
								className={classes(HEAD_CELL_CLASS, column.width, column.optional && OPTIONAL_CLASS)}
							>
								{column.header}
							</th>
						))}
					</tr>
				</thead>
				{groups.map((group, groupIndex) => (
					<tbody key={groupIndex} data-cds-border="leading" className="cds-table-body cds-table-lines">
						{group.heading !== undefined && (
							<tr data-find-omitted="">
								<th
									scope="rowgroup"
									data-cds-th=""
									className={`${HEAD_CELL_CLASS} text-start`}
									colSpan={shown.length - optional.length}
								>
									{group.heading}
								</th>
							</tr>
						)}
						{group.rows.map((row, rowIndex) => (
							<tr key={rowIndex} className="cds-table-row">
								{shown.map((column, columnIndex) => (
									<td
										key={column.key}
										title={column.Cell === undefined ? row[column.key] : undefined}
										className={classes(
											"cds-table-cell h-auto truncate",
											optional.length > 0 && "align-top @md:align-middle",
											column.optional && OPTIONAL_CLASS,
										)}
									>
										<ListingValue row={row} column={column} />
										{columnIndex === 0 &&
											optional.map((extra) => (
												<div
													key={extra.key}
													className="whitespace-normal break-words text-footnote text-secondary @md:hidden"
												>
													<ListingValue row={row} column={extra} />
												</div>
											))}
									</td>
								))}
							</tr>
						))}
					</tbody>
				))}
			</table>
		</div>
	);
}
