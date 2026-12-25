import {Ellipsis, Folder} from "lucide-react";
import {useState} from "react";
import {useAppMounted} from "../lib/app-mounted";
import {DEFAULT_VISIBLE_NAV_SECTIONS} from "../lib/nav-sections";
import {DEFAULT_SIDEBAR_STATE} from "../lib/sidebar-store";
import {getVisibleNavItems, navItems} from "./sidebar/navigation";
import {SidebarToggleIcon} from "./sidebar/primitives";
import {SearchRowContents} from "./sidebar/sidebar-search-field";
import {Icon} from "./ui/icon";
import {NAV_ROW_CLASS as LIVE_NAV_ROW_CLASS} from "./sidebar/new-session-row";
import {useShortcutKeys} from "../hooks/use-shortcut";
import {ROW_CLASS as SESSION_ROW_CLASS} from "./sidebar/session-group-section";
import {SessionSkeleton} from "./session-skeleton";
import {ComposerChinFrame} from "./composer-chin-frame";
import {Skeleton} from "./ui/skeleton";
import {HomePage, QuietGreetingFrame} from "./home/home-page";
import type {ShellChinLabels} from "../lib/shell-chin-store";
import
{
	ADD_BUTTON_CLASS,
	BAR_EFFORT_LABEL_CLASS,
	BAR_MODEL_LABEL_CLASS,
	BAR_MODEL_NAME_CLASS,
	CHIN_EFFORT_LABEL_CLASS,
	CHIN_LEADING_SPACER_CLASS,
	CHIN_MODEL_LABEL_CLASS,
	CHIN_MODEL_NAME_CLASS,
	CHIN_PICKERS_CLASS,
	CHIN_TRIGGER_CLASS,
	COMPOSER_CARD_CLASS,
	COMPOSER_EDITOR_ROW_CLASS,
	COMPOSER_EDITOR_ROW_LG_CLASS,
	COMPOSER_TALL_EDITOR_CLASS,
	ENVIRONMENT_BAR_CLASS,
	ENVIRONMENT_BAR_ROW_CLASS,
	ENVIRONMENT_PICKERS_CLASS,
	ENVIRONMENT_BAR_CHIPS_CLASS,
	ENVIRONMENT_BAR_PLACE_SLOT_CLASS,
	ENVIRONMENT_CHIP_CLASS,
	MODE_CHIP_CLASS,
	MODE_CHIP_LABEL_CLASS,
	PLACE_CHIP_CLASS,
	PROMPT_TEXT_CLASS,
	ROW_FACT_RESERVED_CLASS,
	ROW_FACTS_CLASS,
	USAGE_RING_CLASS,
	USAGE_RING_WRAPPER_CLASS,
} from "./composer-tokens";
import
{
	SESSION_DOCK_COLUMN_CLASS,
	SESSION_DOCK_WRAPPER_CLASS,
	SESSION_FOOTER_CLASS,
	SESSION_TILE_CLASS,
} from "./dock-tokens";
import {fallbackShellFor} from "./fallback-shell";

const NAV_ROW_CLASS =
	"df-nav-row h-[var(--sb-row-h)] rounded-[var(--sb-radius)] flex-1 hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-[inset_0_0_0_1px_var(--upstream-fill-accent),0_0_6px_0_color-mix(in_srgb,var(--upstream-fill-accent)_20%,transparent)]";
const BAR_CLASS = "animate-pulse rounded bg-fill-ghost-hover";
const SESSION_ROW_WIDTHS = ["w-3/4", "w-2/3", "w-5/6", "w-1/2", "w-3/5", "w-4/5", "w-2/3", "w-1/2"];

/**
 * Static app frame painted from the server response.
 *
 * The root route sets `ssr: false`, so no route renders any HTML on the server
 * and the client cannot paint until the bundle downloads, parses and hydrates.
 * This component lives in `shellComponent`, which does render on the server, so
 * a hard load paints the current shell's layout immediately instead of a blank
 * white frame: the sidebar's titlebar, New row, nav and session list, and the
 * same session skeleton an in-app switch shows, above the composer. It stays
 * up through hydration and the route loaders, and removes itself in the same
 * commit the real `RootApplication` first mounts (`useMarkAppMounted`).
 */

/**
 * Upstream draws its composer while loading: the card with the + and the placeholder, over the
 * chin's model and effort, mode chip, and usage ring. It reuses the live composer's classes so
 * hydration does not move anything. The server fills in the labels from settings.json and records
 * them on the chin, where the hydrating client reads them back. On home the chin's controls sit in
 * the environment bar after a placeholder for the project picker, as the live home composer's do.
 */
function FallbackComposer({
	placeholder,
	chin,
	environment = false,
}: {
	placeholder: string;
	chin: ShellChinLabels | null;
	environment?: boolean;
})
{
	const painted = chin === null ? undefined : JSON.stringify(chin);
	// The home composer is upstream's large one, as the live home's is.
	const large = environment;
	return (
		<div data-cds="ChatComposer" className="flex w-full min-w-0 flex-col font-sans">
			<div
				data-fallback-composer=""
				data-composer-size={large ? "lg" : undefined}
				className={COMPOSER_CARD_CLASS}
			>
				<div className={large ? COMPOSER_EDITOR_ROW_LG_CLASS : COMPOSER_EDITOR_ROW_CLASS}>
					<div className="absolute left-0 bottom-0 flex min-h-7 items-center">
						<span data-fallback-add="" className={ADD_BUTTON_CLASS}>
							<Icon name="Add" size="auto" data-fallback-chin-readout="" />
						</span>
					</div>
					<span
						data-fallback-placeholder=""
						className={`block py-1 pl-1 ${PROMPT_TEXT_CLASS} text-placeholder${large ? ` ${COMPOSER_TALL_EDITOR_CLASS}` : ""}`}
					>
						{placeholder}
					</span>
				</div>
			</div>
			{environment ? (
				<div data-fallback-environment-bar="" data-fallback-chin={painted} className={ENVIRONMENT_BAR_CLASS}>
					<div className={ENVIRONMENT_BAR_ROW_CLASS}>
						<div className={ENVIRONMENT_BAR_CHIPS_CLASS}>
							<div className={ENVIRONMENT_BAR_PLACE_SLOT_CLASS}>
								<span className={PLACE_CHIP_CLASS}>
									<Folder aria-hidden="true" className="-ms-1 size-4 shrink-0" />
									<span className={`h-3 w-16 ${BAR_CLASS}`} />
								</span>
							</div>
						</div>
						<FallbackChinControls chin={chin} surface="bar" />
					</div>
				</div>
			) : (
				<ComposerChinFrame
					data-fallback-chin={painted}
					leading={<span aria-hidden="true" className={CHIN_LEADING_SPACER_CLASS} />}
					trailing={<FallbackChinControls chin={chin} surface="chin" />}
				>
					{/* The session's folder, place and branch aren't known yet, so their group stays empty. */}
					<div data-fallback-row-facts="" className={ROW_FACTS_CLASS}>
						<span className={ROW_FACT_RESERVED_CLASS} />
					</div>
				</ComposerChinFrame>
			)}
		</div>
	);
}

/** The chin's model and effort, then a chip for any mode but Auto, then the usage ring, as the live ComposerChin lays them out. */
function FallbackChinControls({chin, surface}: {chin: ShellChinLabels | null; surface: "bar" | "chin"})
{
	const bar = surface === "bar";
	// The live chip before its badge settings load: the name alone, and nothing for Auto.
	const modeChip = chin !== null && chin.mode !== "Auto" && (
		<span data-fallback-chin-readout="" className={MODE_CHIP_CLASS}>
			<span className={`${MODE_CHIP_LABEL_CLASS} text-primary pe-md`}>{chin.mode}</span>
		</span>
	);
	const controls = (
		<>
			<span data-fallback-chin-readout="" className={CHIN_TRIGGER_CLASS}>
				{chin && (
					<span className={bar ? BAR_MODEL_LABEL_CLASS : CHIN_MODEL_LABEL_CLASS}>
						<span className={bar ? BAR_MODEL_NAME_CLASS : CHIN_MODEL_NAME_CLASS}>{chin.model}</span>
						<span
							className={bar ? BAR_EFFORT_LABEL_CLASS : CHIN_EFFORT_LABEL_CLASS}
						>{` ${chin.effort}`}</span>
					</span>
				)}
			</span>
			{modeChip && (bar ? <span className={ENVIRONMENT_CHIP_CLASS}>{modeChip}</span> : modeChip)}
			<span className={USAGE_RING_WRAPPER_CLASS}>
				<span className={USAGE_RING_CLASS}>
					<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true">
						<circle cx="6" cy="6" r="5" fill="none" strokeWidth="2" stroke="var(--color-alpha-2)" />
					</svg>
				</span>
			</span>
		</>
	);
	return (
		<span data-fallback-chin-end="" className={bar ? ENVIRONMENT_PICKERS_CLASS : CHIN_PICKERS_CLASS}>
			{controls}
		</span>
	);
}

/**
 * The artifacts page while it loads, in its own layout: the root's top row and gutter-less slot, the
 * page's own padded max-width box with the compact header's title and tab row, then a card grid like the
 * loaded page's.
 */
function ArtifactsSkeleton()
{
	return (
		<div data-testid="artifacts-skeleton" className="min-h-0 flex-1 overflow-hidden">
			<div className="min-h-9 max-sm:h-12" />
			<div>
				<div className="mx-auto flex sm:-mt-1 w-full max-w-5xl flex-col px-md md:px-8">
					<span className={`h-8 w-36 ${BAR_CLASS}`} />
					<div className="mt-5 flex h-8 items-center gap-2">
						<span className={`h-6 w-10 ${BAR_CLASS}`} />
						<span className={`h-6 w-12 ${BAR_CLASS}`} />
						<span className={`h-6 w-28 ${BAR_CLASS}`} />
						{/* Upstream holds only Search and List view while loading: no Filter button yet. */}
						<span data-artifacts-skeleton-toolbar="" className="ms-auto flex gap-2">
							{[0, 1].map((index) => (
								<span key={index} className={`size-6 ${BAR_CLASS}`} />
							))}
						</span>
					</div>
					<div
						data-artifacts-skeleton-grid=""
						className="grid grid-cols-1 gap-6 pt-7 sm:grid-cols-2 md:grid-cols-3"
					>
						{[0, 1, 2, 3, 4, 5].map((index) => (
							<div
								key={index}
								data-artifacts-skeleton-card=""
								className="flex h-full flex-col rounded-card bg-surface-2 shadow-card-ring"
							>
								<div className="h-[160px]" />
								<div className="mx-px border-t border-alpha-1" />
								<div className="flex flex-col gap-1.5 p-3.5">
									<div className="flex h-[1lh] items-center text-body">
										<Skeleton
											className="rounded"
											style={
											{
												width: "70%",
												height: 14,
											}}
										/>
									</div>
									<div className="flex h-[1lh] items-center text-caption">
										<Skeleton
											className="rounded"
											style={
											{
												width: "50%",
												height: 11,
											}}
										/>
									</div>
								</div>
							</div>
						))}
					</div>
				</div>
			</div>
		</div>
	);
}

/**
 * The home page while it loads, in the loaded quiet start's own layout: the "New session" titlebar over the greeting
 * head (a bar where the greeting goes, since the account name isn't known yet), the large home composer in the
 * quiet-start column, then the foot, empty until the quiet-start rows load.
 */
function HomeSkeleton({chin}: {chin: ShellChinLabels | null})
{
	return (
		<HomePage
			testId="home-skeleton"
			greeting={
				<QuietGreetingFrame>
					<span className={`inline-block h-[0.8em] w-[12ch] align-middle ${BAR_CLASS}`} />
				</QuietGreetingFrame>
			}
			dock={
				<div>
					<FallbackComposer placeholder="Describe a task or ask a question" chin={chin} environment />
				</div>
			}
		/>
	);
}

/** The labels the server painted, so hydration renders the same chin; null outside a hydrating page. */
function readPaintedChin(): ShellChinLabels | null
{
	if (typeof document === "undefined") return null;
	const painted = document
		.querySelector("#app-shell-fallback [data-fallback-chin]")
		?.getAttribute("data-fallback-chin");
	if (!painted) return null;
	try
	{
		const parsed: unknown = JSON.parse(painted);
		return isShellChinLabels(parsed) ? parsed : null;
	}
	catch
	{
		return null;
	}
}

function isShellChinLabels(value: unknown): value is ShellChinLabels
{
	if (typeof value !== "object" || value === null) return false;
	const {mode, model, effort} = value as Partial<Record<keyof ShellChinLabels, unknown>>;
	return typeof mode === "string" && typeof model === "string" && typeof effort === "string";
}

export function AppShellFallback({
	pathname = "",
	chin = null,
}: {
	pathname?: string;
	/** The chin's labels, which only the server knows; null paints the chin's icons alone. */
	chin?: ShellChinLabels | null;
})
{
	const appMounted = useAppMounted();
	const shell = fallbackShellFor(pathname);
	const [labels] = useState(() => chin ?? readPaintedChin());
	const {keys: searchKeys} = useShortcutKeys("search_or_start");

	if (appMounted) return null;

	const newRowContents = (
		<>
			<span className="df-leading-slot">
				<Icon name="Add" size="auto" />
			</span>
			<span className="min-w-0 flex-1 truncate">New</span>
		</>
	);

	return (
		<div
			id="app-shell-fallback"
			data-testid="app-shell-fallback"
			aria-hidden="true"
			className="flex h-[var(--app-visual-viewport-height,100dvh)]"
		>
			<div
				aria-label="Sidebar"
				// Upstream's code-frame sidebar marker, as on the live navs (Sidebar.tsx).
				data-code-list=""
				style={
				{
					"--sidebar-width": `${DEFAULT_SIDEBAR_STATE.width}px`,
				}}
				className="relative hidden h-full w-[var(--sidebar-width)] shrink-0 flex-col border-r-[0.5px] border-border bg-[var(--sb-bg)] min-[701px]:flex"
			>
				<div className="relative z-[1] -mb-1 flex h-[45px] touch:h-12 shrink-0 items-center px-2">
					<div className="flex w-8 shrink-0 justify-center self-start pt-3">
						<span className="flex size-6 items-center justify-center text-secondary opacity-70 [&_svg]:size-4">
							<SidebarToggleIcon />
						</span>
					</div>
					<span className="ml-1.5 font-voice text-[20px] leading-none font-medium whitespace-nowrap text-primary">
						Claude Code Browser
					</span>
				</div>
				<div aria-hidden="true" className="h-1 shrink-0" />

				<div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2">
					<div data-nav-block="" className="shrink-0">
						<div className="flex items-center">
							<span data-row="" className={`mt-1 ${NAV_ROW_CLASS}`}>
								{newRowContents}
							</span>
						</div>
						<span data-row="" className={LIVE_NAV_ROW_CLASS}>
							<SearchRowContents keys={searchKeys} />
						</span>
						<div aria-hidden="true" className="h-1 shrink-0" />
					</div>
					<div data-nav-block="" className="-mt-1 shrink-0">
						{getVisibleNavItems(navItems, DEFAULT_VISIBLE_NAV_SECTIONS).pinned.map((item) =>
						{
							const Icon = item.icon;
							return (
								<span key={item.to} data-row="" className={NAV_ROW_CLASS}>
									<span className="df-leading-slot">
										<Icon aria-hidden="true" />
									</span>
									<span className="min-w-0 flex-1 truncate">{item.label}</span>
								</span>
							);
						})}
						<div className="flex items-center">
							<span data-row="" className={NAV_ROW_CLASS}>
								<span className="df-leading-slot">
									<Ellipsis aria-hidden="true" />
								</span>
								<span className="min-w-0 flex-1 truncate">More</span>
							</span>
						</div>
						<div className="h-[11.5px] shrink-0" />
					</div>

					<div className={SESSION_ROW_CLASS}>
						<span className={`h-3 w-16 ${BAR_CLASS}`} />
					</div>
					{SESSION_ROW_WIDTHS.map((width, index) => (
						<div key={index} data-fallback-session-row="" className={SESSION_ROW_CLASS}>
							<span className={`h-3.5 ${width} ${BAR_CLASS}`} />
						</div>
					))}
				</div>

				<div
					data-testid="sidebar-footer"
					className="flex h-12 shrink-0 items-center gap-2 border-t-[0.5px] border-border p-2"
				>
					<span className="flex h-8 min-w-0 items-center gap-2 px-1">
						<span className={`size-6 rounded-full ${BAR_CLASS}`} />
						<span className={`h-3 w-24 ${BAR_CLASS}`} />
					</span>
				</div>
			</div>

			<div className="flex min-w-0 flex-1 flex-col bg-surface-2">
				{shell === "artifacts" ? (
					<ArtifactsSkeleton />
				) : shell === "home" ? (
					// The loaded home page's tile shell, so the titlebar does not jump on hydration.
					<div data-route-tile-shell="home">
						<div className="min-h-0 flex-1">
							<HomeSkeleton chin={labels} />
						</div>
					</div>
				) : (
					// The loaded session's tile shell, chat tile and footer, so the composer lands where it hydrates.
					<div data-route-tile-shell="session">
						<div className="min-h-0 flex-1">
							<div data-session-tile className={SESSION_TILE_CLASS}>
								<div className="min-h-0 flex-1 overflow-hidden">
									<SessionSkeleton />
								</div>
								<div className={SESSION_FOOTER_CLASS}>
									<div className={`${SESSION_DOCK_WRAPPER_CLASS} pt-2`}>
										<div className={SESSION_DOCK_COLUMN_CLASS}>
											<FallbackComposer placeholder="Type / for commands" chin={labels} />
										</div>
									</div>
								</div>
							</div>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
