import {useQuery} from "@tanstack/react-query";
import type {ReactNode} from "react";
import {useNow} from "../../hooks/use-now";
import {type StorageUsage, storageUsageQueryOptions} from "../../lib/api/storage-usage";
import {formatFileSize} from "../../lib/file-preview";
import {formatRelativeTimestamp} from "../../lib/timestamp-format";
import {Skeleton} from "../ui/skeleton";
import {StackedMeter, type StackedMeterCategory, StackedMeterGroup, StackedMeterSwatch} from "../ui/stacked-meter";
import {SettingsRow, SettingsSection} from "./settings-row";

/*
 * Settings ▸ Storage, a read-only version of the desktop app's Storage tab: the total disk space, a meter of it by
 * area, and the meter's legend. Upstream's Cowork area and cleanup buttons are left out.
 */

type StorageArea = "code" | "runtime" | "app";

const STORAGE_AREAS: readonly (StackedMeterCategory &
{
	id: StorageArea;
})[] = [
	{
		id: "code",
		label: "Code sessions and worktrees",
	},
	{
		id: "runtime",
		label: "Runtime",
	},
	{
		id: "app",
		label: "App caches and logs",
		color: "muted",
	},
];

/** Upstream's `ti`: each area's total. */
function areaTotals({code, runtime, app}: StorageUsage): Record<StorageArea, number>
{
	return {
		code: code.transcriptsBytes + code.fileHistoryBytes + code.todosBytes + code.shellSnapshotsBytes,
		runtime: runtime.claudeCodeBytes,
		app: app.indexBytes + app.logsBytes + app.otherCachesBytes,
	};
}

function StorageSkeleton()
{
	return (
		<div aria-busy="true" className="py-sm">
			<div className="flex flex-col gap-md">
				<Skeleton className="rounded h-5 w-1/3" />
				<Skeleton className="rounded h-2 w-full" />
				<Skeleton className="rounded h-5 w-2/3" />
				<Skeleton className="rounded h-5 w-1/2" />
			</div>
		</div>
	);
}

function DiskSpaceRow({
	description,
	children,
	below,
}: {
	description: ReactNode;
	children?: ReactNode;
	below?: ReactNode;
})
{
	return (
		<SettingsSection>
			<SettingsRow slug="disk-space-used" title="Disk space used" description={description} below={below}>
				{children}
			</SettingsRow>
		</SettingsSection>
	);
}

function StorageByArea({totals}: {totals: Record<StorageArea, number>})
{
	return (
		<StackedMeterGroup categories={STORAGE_AREAS} formatValue={formatFileSize}>
			<div className="flex flex-col gap-sm">
				<StackedMeter values={totals} readout label="Storage by area" />
				<ul role="list" className="flex flex-wrap items-center gap-x-lg gap-y-xs">
					{STORAGE_AREAS.map(({id, label}) => (
						<li key={id} className="inline-flex items-center gap-xs whitespace-nowrap text-footnote">
							<StackedMeterSwatch series={id} />
							<span className="text-secondary">{label}</span>
							<span className="tabular-nums text-muted-as-secondary">{formatFileSize(totals[id])}</span>
						</li>
					))}
				</ul>
			</div>
		</StackedMeterGroup>
	);
}

function StoragePanel({usage}: {usage: StorageUsage})
{
	const now = useNow();
	const totals = areaTotals(usage);
	const checked = formatRelativeTimestamp(new Date(usage.computedAt).toISOString(), now);
	return (
		<DiskSpaceRow
			description={
				<>
					Checked {checked}.
					{usage.incomplete ? (
						<>
							{" "}
							<br />
							Some folders weren’t measured, so the total could be higher.
						</>
					) : null}
				</>
			}
			below={<StorageByArea totals={totals} />}
		>
			<span className="text-body-medium text-primary tabular-nums">
				{usage.incomplete ? (
					<>
						<span className="font-normal text-secondary">At least</span>{" "}
					</>
				) : null}
				{formatFileSize(totals.code + totals.runtime + totals.app)}
			</span>
		</DiskSpaceRow>
	);
}

export function StorageSettings()
{
	const {data: usage, isError} = useQuery(storageUsageQueryOptions);
	if (usage !== undefined) return <StoragePanel usage={usage} />;
	if (isError) return <DiskSpaceRow description="Couldn’t calculate storage. Try again." />;
	return <StorageSkeleton />;
}
