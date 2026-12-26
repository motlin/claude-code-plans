import {useQuery, useQueryClient} from "@tanstack/react-query";
import type {ReactNode} from "react";
import {useNow} from "../../hooks/use-now";
import {type StorageUsage, storageUsageQueryOptions, storageUsageRefreshOptions} from "../../lib/api/storage-usage";
import {formatFileSize} from "../../lib/file-preview";
import {pluralize} from "../../lib/pluralize";
import {type ChartColor, chartPaint} from "../../lib/stacked-meter-layout";
import {formatRelativeTimestamp} from "../../lib/timestamp-format";
import {useToast} from "../toast-context";
import {CdsButton} from "../ui/button";
import * as Collapsible from "../ui/collapsible";
import {DIALOG_FOOTER_CLASS} from "../ui/dialog-pad";
import {Icon} from "../ui/icon";
import {Skeleton} from "../ui/skeleton";
import {StackedMeter, type StackedMeterCategory, StackedMeterGroup, StackedMeterSwatch} from "../ui/stacked-meter";
import {SettingsRow, SettingsSection} from "./settings-row";

/*
 * Settings ▸ Storage, a read-only version of the desktop app's Storage tab: the total disk space, a meter of it by
 * area with its legend, a row per area with its kinds under Details, and Refresh. Upstream's Cowork area, Open folder
 * and cleanup buttons are left out.
 */

const MEASURE_FAILED = "Couldn’t calculate storage. Try again.";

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

interface StorageKind
{
	label: string;
	bytes: number;
}

/** Upstream's `xr`: each kind's opacity, in order, over the area's one colour. */
const KIND_OPACITY = [1, 0.72, 0.5, 0.32] as const;

/** Upstream's `Sr`: an area's kinds as a 4px bar and its legend, without the empty kinds. */
function KindMeter({label, color, kinds}: {label: string; color: ChartColor; kinds: readonly StorageKind[]})
{
	const shown = kinds.filter(({bytes}) => bytes > 0);
	const total = shown.reduce((sum, {bytes}) => sum + bytes, 0);
	const paint = (index: number) => (
	{
		backgroundColor: chartPaint(color),
		opacity: KIND_OPACITY[index],
	});
	return (
		<div className="flex flex-col gap-xs">
			<div
				role="img"
				aria-label={`${label}: ${shown.map((kind) => `${kind.label} ${formatFileSize(kind.bytes)}`).join("; ")}`}
				className="flex h-1 w-full gap-px overflow-hidden rounded-full bg-surface-2"
			>
				{shown.map((kind, index) => (
					<div
						key={kind.label}
						style={
						{
							width: `${(kind.bytes / total) * 100}%`,
							...paint(index),
						}}
					/>
				))}
			</div>
			<ul role="list" className="flex flex-wrap items-center gap-x-lg gap-y-xs">
				{shown.map((kind, index) => (
					<li key={kind.label} className="inline-flex items-center gap-xs whitespace-nowrap text-footnote">
						<span aria-hidden="true" className="inline-block size-2 rounded-full" style={paint(index)} />
						<span className="text-secondary">{kind.label}</span>
						<span className="tabular-nums text-muted-as-secondary">{formatFileSize(kind.bytes)}</span>
					</li>
				))}
			</ul>
		</div>
	);
}

/** One area's size, with its kinds under Details (upstream's `ai`). An empty area has no Details. */
function AreaRow({
	slug,
	title,
	description,
	bytes,
	detailsLabel,
	children,
}: {
	slug: string;
	title: string;
	description: string;
	bytes: number;
	detailsLabel: string;
	children: ReactNode;
})
{
	return (
		<SettingsRow
			slug={slug}
			title={title}
			description={description}
			below={
				bytes > 0 ? (
					<Collapsible.Root>
						<Collapsible.Trigger className="text-footnote" aria-label={detailsLabel}>
							Details
						</Collapsible.Trigger>
						<Collapsible.Panel>
							<div className="flex flex-col gap-sm pt-sm">{children}</div>
						</Collapsible.Panel>
					</Collapsible.Root>
				) : undefined
			}
		>
			<span className="text-body text-primary tabular-nums">{formatFileSize(bytes)}</span>
		</SettingsRow>
	);
}

function countLabel(count: number, singular: string): string
{
	return `${count.toLocaleString("en-US")} ${pluralize(count, singular)}`;
}

function AreaRows({usage: {code, runtime, app}, totals}: {usage: StorageUsage; totals: Record<StorageArea, number>})
{
	return (
		<>
			<AreaRow
				slug="code-sessions-and-worktrees"
				title="Code sessions and worktrees"
				description={`${countLabel(code.sessionCount, "session")}.`}
				bytes={totals.code}
				detailsLabel="Code session details"
			>
				<KindMeter
					label="Code storage by kind"
					color="categorical-2"
					kinds={[
						{
							label: "Conversation history",
							bytes: code.transcriptsBytes,
						},
						{
							label: "File history",
							bytes: code.fileHistoryBytes,
						},
						{
							label: "To-do lists",
							bytes: code.todosBytes,
						},
						{
							label: "Shell snapshots",
							bytes: code.shellSnapshotsBytes,
						},
					]}
				/>
			</AreaRow>
			<AreaRow
				slug="runtime"
				title="Runtime"
				description={
					runtime.claudeCodeVersionCount === 0
						? "Claude Code downloads."
						: `${countLabel(runtime.claudeCodeVersionCount, "installed Claude Code version")}.`
				}
				bytes={totals.runtime}
				detailsLabel="Runtime details"
			>
				<KindMeter
					label="Runtime storage by kind"
					color="categorical-3"
					kinds={[
						{
							label: "Claude Code",
							bytes: runtime.claudeCodeBytes,
						},
					]}
				/>
			</AreaRow>
			<AreaRow
				slug="app-caches-and-logs"
				title="App caches and logs"
				description="Session index, logs and other caches."
				bytes={totals.app}
				detailsLabel="App cache details"
			>
				<KindMeter
					label="App storage by kind"
					color="muted"
					kinds={[
						{
							label: "Session index",
							bytes: app.indexBytes,
						},
						{
							label: "Logs",
							bytes: app.logsBytes,
						},
						{
							label: "Other",
							bytes: app.otherCachesBytes,
						},
					]}
				/>
			</AreaRow>
		</>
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

function StoragePanel({usage, refreshing}: {usage: StorageUsage; refreshing: boolean})
{
	const now = useNow();
	const totals = areaTotals(usage);
	const checked = formatRelativeTimestamp(new Date(usage.computedAt).toISOString(), now);
	return (
		<SettingsSection>
			<SettingsRow
				slug="disk-space-used"
				title="Disk space used"
				description={
					<>
						{refreshing ? `Measuring again… Last checked ${checked}.` : `Checked ${checked}.`}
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
			</SettingsRow>
			<AreaRows usage={usage} totals={totals} />
		</SettingsSection>
	);
}

function StorageContent({
	usage,
	isError,
	refreshing,
}: {
	usage: StorageUsage | undefined;
	isError: boolean;
	refreshing: boolean;
})
{
	if (usage !== undefined) return <StoragePanel usage={usage} refreshing={refreshing} />;
	if (!isError) return <StorageSkeleton />;
	return (
		<SettingsSection>
			<SettingsRow slug="disk-space-used" title="Disk space used" description={MEASURE_FAILED} />
		</SettingsSection>
	);
}

export function StorageSettings()
{
	const queryClient = useQueryClient();
	const toast = useToast();
	const {data: usage, isError, isFetching} = useQuery(storageUsageQueryOptions);
	const refresh = () =>
	{
		queryClient.query(storageUsageRefreshOptions).catch(() =>
		{
			toast(
				{
					kind: "error",
					message: MEASURE_FAILED,
				},
			);
		});
	};
	// Upstream's Refresh is disabled during the first measure and busy during a later one.
	const refreshing = isFetching && usage !== undefined;
	return (
		<>
			<StorageContent usage={usage} isError={isError} refreshing={refreshing} />
			<div className={DIALOG_FOOTER_CLASS}>
				<CdsButton
					variant="secondary"
					icon={<Icon name="ArrowClockwise" />}
					disabled={isFetching && !refreshing}
					busy={refreshing}
					busyLabel="Refreshing…"
					onClick={refresh}
				>
					Refresh
				</CdsButton>
			</div>
		</>
	);
}
