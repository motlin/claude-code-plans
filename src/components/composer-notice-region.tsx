import
{
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type AnimationEvent,
	type ReactNode,
	type RefObject,
} from "react";
import {COMPOSER_NOTICE_REGION} from "../lib/composer-notice-region-gate";
import {NOTICE_ORDER, orderNotices, type NoticeSlot, type OrderedNotice} from "../lib/composer-notices";
import
{
	EntriesContext,
	InRegionContext,
	RegistryContext,
	type RegionEntry,
	type Registry,
} from "./composer-notice-context";

/** Upstream cds-reveal-in at --cds-dur-base (.2s) with --cds-ease-out, motion-safe only. */
export const NOTICE_ENTER_CLASS = "motion-safe:animate-[reveal-in_200ms_cubic-bezier(.165,.84,.44,1)_both]";

/** Upstream's exit (`PY` = cds-reveal-out) at --cds-dur-base with --cds-ease-out, motion-safe only. */
export const NOTICE_EXIT_CLASS = "motion-safe:animate-[reveal-out_200ms_cubic-bezier(.165,.84,.44,1)_both]";

/** Upstream `QU` drops every exiting notice 300ms after the exiting set last changed, if animationend never fired. */
const EXIT_HOLD_MS = 300;

/**
 * Upstream's notice provider (`hn`): bands under it register descriptors by slot instead of
 * rendering inline, and the region stacks them. With COMPOSER_NOTICE_REGION off it provides no
 * registry, so every band draws inline in its own slot.
 */
export function ComposerNoticeProvider({children}: {children?: ReactNode})
{
	const [entries, setEntries] = useState<ReadonlyMap<NoticeSlot, RegionEntry>>(new Map());
	const regionMounted = useRef(false);
	const registry = useMemo<Registry>(
		() => (
		{
			register: (slot, notice) =>
			{
				setEntries((previous) =>
				{
					const existing = previous.get(slot);
					// A re-registration of the same notice keeps its enter decision, so it doesn't replay the reveal.
					const early =
						existing !== undefined && existing.id === notice.id ? existing.early : !regionMounted.current;
					return new Map(previous).set(
						slot,
						{
							id: notice.id,
							content: notice.content,
							early,
						},
					);
				});
			},
			unregister: (slot) =>
			{
				setEntries((previous) =>
				{
					if (!previous.has(slot)) return previous;
					const next = new Map(previous);
					next.delete(slot);
					return next;
				});
			},
			setRegionMounted: (mounted) =>
			{
				regionMounted.current = mounted;
			},
		}),
		[],
	);
	return (
		<RegistryContext.Provider value={COMPOSER_NOTICE_REGION ? registry : null}>
			<EntriesContext.Provider value={entries}>{children}</EntriesContext.Provider>
		</RegistryContext.Provider>
	);
}

interface RegionItem extends OrderedNotice<RegionEntry>
{
	readonly exiting: boolean;
}

/** Merges notices still leaving into the live list, each at its slot's NOTICE_ORDER position. */
function mergeLeaving(live: OrderedNotice<RegionEntry>[], leaving: readonly OrderedNotice<RegionEntry>[]): RegionItem[]
{
	const items: RegionItem[] = [
		...live.map((item) => (
		{
			...item,
			exiting: false,
		})),
		...leaving.map((item) => (
		{
			...item,
			exiting: true,
		})),
	];
	const rank = (item: RegionItem) => NOTICE_ORDER.indexOf(item.slot) * 2 + (item.exiting ? 0 : 1);
	return items.toSorted((a, b) => rank(a) - rank(b));
}

/**
 * Upstream's region (`gce` + cds `ChatComposerNotices`): every registered notice stacked in
 * NOTICE_ORDER inside one polite status list. The wrapper's -mb-1.5 cancels the dock column's gap.
 * A withdrawn notice stays in place, inert, until its exit animation ends or 300ms pass (`QU`).
 */
export function ComposerNoticeRegion()
{
	const registry = useContext(RegistryContext);
	const entries = useContext(EntriesContext);
	const listRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() =>
	{
		registry?.setRegionMounted(true);
		return () =>
		{
			registry?.setRegionMounted(false);
		};
	}, [registry]);

	const live = orderNotices(entries);
	// Derived during render (not in an effect) so a leaving item keeps its DOM node and focus.
	const [previousLive, setPreviousLive] = useState(live);
	const [leaving, setLeaving] = useState<readonly OrderedNotice<RegionEntry>[]>([]);
	let currentLeaving = leaving;
	if (previousLive.map(({key}) => key).join() !== live.map(({key}) => key).join())
	{
		const liveKeys = new Set(live.map(({key}) => key));
		currentLeaving = [
			...leaving.filter(({key}) => !liveKeys.has(key)),
			...previousLive.filter(({key}) => !liveKeys.has(key) && !leaving.some((item) => item.key === key)),
		];
		setPreviousLive(live);
		setLeaving(currentLeaving);
	}

	const leavingKeys = currentLeaving.map(({key}) => key).join();
	useEffect(() =>
	{
		if (leavingKeys === "") return undefined;
		const timer = setTimeout(() =>
		{
			setLeaving([]);
		}, EXIT_HOLD_MS);
		return () =>
		{
			clearTimeout(timer);
		};
	}, [leavingKeys]);

	const onExited = (key: string) =>
	{
		setLeaving((previous) => previous.filter((item) => item.key !== key));
	};

	if (registry === null) return null;

	return (
		<div data-cds-dock-group="" data-code-column-notices="" className="-mb-1.5 compact:-mb-1.5 comfortable:-mb-2">
			<div
				ref={listRef}
				data-cds="ChatComposerNotices"
				data-cds-dock-group=""
				data-cds-landing-label="Notices"
				className="group/notices w-full outline-none"
			>
				<div
					role="status"
					aria-live="polite"
					aria-atomic="false"
					className="relative after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:bottom-[var(--cds-gap-xs)] after:rounded-composer after:content-[''] group-focus-visible/notices:after:z-[1] group-focus-visible/notices:after:shadow-focus group-focus-visible/notices:after:outline-hidden"
				>
					<InRegionContext.Provider value>
						{mergeLeaving(live, currentLeaving).map((item) => (
							<NoticeItem key={item.key} item={item} listRef={listRef} onExited={onExited} />
						))}
					</InRegionContext.Provider>
				</div>
			</div>
		</div>
	);
}

/**
 * Upstream `QdV`: makes the list root a transient focus landing (tabindex -1, role group, labelled
 * by data-cds-landing-label) and strips all three once focus leaves it.
 */
function landOnNotices(root: HTMLElement)
{
	const doc = root.ownerDocument;
	const release = () =>
	{
		if (doc.activeElement === root) return;
		root.removeEventListener("blur", release);
		doc.removeEventListener("focusin", release);
		root.removeAttribute("role");
		root.removeAttribute("aria-label");
		root.removeAttribute("tabindex");
	};
	root.setAttribute("tabindex", "-1");
	root.setAttribute("role", "group");
	root.setAttribute("aria-label", root.getAttribute("data-cds-landing-label") ?? "");
	root.addEventListener("blur", release);
	doc.addEventListener("focusin", release);
	root.focus(
		{
			preventScroll: true,
		},
	);
	release();
}

function NoticeItem({
	item,
	listRef,
	onExited,
}: {
	item: RegionItem;
	listRef: RefObject<HTMLDivElement | null>;
	onExited: (key: string) => void;
})
{
	const ref = useRef<HTMLDivElement>(null);
	const {exiting, key, notice} = item;
	useLayoutEffect(() =>
	{
		const element = ref.current;
		if (element === null) return;
		// Upstream `Vq`/`WY`: focus inside a leaving notice moves to the list root before it goes inert.
		if (exiting && element.contains(document.activeElement) && listRef.current !== null)
			landOnNotices(listRef.current);
		element.toggleAttribute("inert", exiting);
	}, [exiting, listRef]);
	// Upstream `Br`: each item pads by gap-xs (6px compact / 8px comfortable).
	const className = exiting
		? `pb-[var(--cds-gap-xs)] ${NOTICE_EXIT_CLASS} pointer-events-none`
		: notice.early
			? "pb-[var(--cds-gap-xs)]"
			: `pb-[var(--cds-gap-xs)] ${NOTICE_ENTER_CLASS}`;
	return (
		<div
			ref={ref}
			data-cds-dock-card=""
			data-cds-dock-leaving={exiting ? "" : undefined}
			className={className}
			aria-hidden={exiting || undefined}
			onAnimationEnd={
				exiting
					? (event: AnimationEvent<HTMLDivElement>) =>
						{
							if (event.target === event.currentTarget) onExited(key);
						}
					: undefined
			}
		>
			{notice.content}
		</div>
	);
}
