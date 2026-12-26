import {pageTitle} from "../lib/route-title";
import {createFileRoute, Outlet, useLocation, useNavigate} from "@tanstack/react-router";
import {useLayoutEffect, useRef, useState} from "react";
import {CustomizeHeader} from "../components/customize/customize-header";
import {routeOptions} from "../components/customize/customize-navigation";
import {CustomizeUnifiedSearch} from "../components/customize/customize-unified-search";
import {prefetchUnifiedSearch} from "../components/customize/section-prefetch";
import
{
	type CustomizeSearch,
	customizeSearchSchema,
	dropEmpty,
	sectionForPathname,
} from "../components/customize/sections";

/** Upstream's 48px crumb bar, the pinned height until the header box is measured. */
const CRUMB_BAR_HEIGHT = 48;

export const Route = createFileRoute("/customize")(
	{
		component: CustomizeLayout,
		validateSearch: customizeSearchSchema,
		loaderDeps: ({search}) => (
		{
			searching: search.q !== undefined && search.q !== "",
		}),
		loader: ({context: {queryClient}, deps: {searching}}) =>
		{
			if (searching) prefetchUnifiedSearch(queryClient);
		},
		head: () => (
		{
			meta: [pageTitle("Customize")],
		}),
		staticData:
		{
			pageGutter: "tight",
		},
	},
);

/**
 * Shell for every `/customize/<section>` page: the shared header (tabs,
 * Yours | Discover, search, Filter, Sort), pinned while the list scrolls, above the section body. It renders
 * `<Outlet />` for the section routes nested under it, except while `?q=` holds a
 * query: then every section and view shows upstream's unified results instead.
 */
function CustomizeLayout()
{
	const pathname = useLocation(
		{
			select: (location) => location.pathname,
		},
	);
	const search = Route.useSearch();
	const section = sectionForPathname(pathname);
	const navigate = useNavigate();
	const updateSearch = (patch: Partial<CustomizeSearch>) =>
		void navigate(
			{
				from: Route.fullPath,
				to: section.to,
				search: (previous: CustomizeSearch) =>
					dropEmpty(
						{
							...previous,
							...patch,
						},
					),
				replace: true,
			},
		);

	const headerRef = useRef<HTMLDivElement>(null);
	const [scrollOffset, setScrollOffset] = useState(CRUMB_BAR_HEIGHT);

	// Upstream shared-20 `BJ` sums its crumb bar and header; the one sticky box here (pt-12 is the crumb bar) measures both.
	useLayoutEffect(() =>
	{
		const header = headerRef.current;
		if (header === null || typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver(() =>
		{
			if (header.offsetHeight > 0) setScrollOffset(header.offsetHeight);
		});
		observer.observe(header);
		return () =>
		{
			observer.disconnect();
		};
	}, []);

	return (
		<div data-testid="customize-page" className="flex w-full flex-col bg-surface-1 text-body text-primary">
			{/* Upstream's sticky `customize-crumb-bar` and PageHeader: the negative margin pulls the
			    header over the root's empty top row so the band behind the sidebar trigger pins with it. */}
			<div
				ref={headerRef}
				className="sticky top-0 z-10 mx-auto -mt-12 w-full max-w-5xl bg-surface-1 px-4 pt-12 pb-6 sm:-mt-9 md:px-8"
			>
				<CustomizeHeader section={section} search={search} onSearchChange={updateSearch} />
			</div>
			<div
				id="customize-pane"
				role="tabpanel"
				aria-labelledby={`customize-section-tab-customize-${section.id}`}
				className="mx-auto w-full max-w-5xl px-4 md:px-8"
				style={
				{
					"--list-header-scroll-offset": `${scrollOffset}px`,
				}}
			>
				{search.q === undefined || search.q === "" ? (
					<Outlet />
				) : (
					<CustomizeUnifiedSearch
						q={search.q}
						surface="page"
						onOpen={(hit) =>
						{
							if (hit.open === null) return;
							if (hit.open.kind === "external")
							{
								window.open(hit.open.href, "_blank", "noopener,noreferrer");
								return;
							}
							void navigate(routeOptions(hit.open));
						}}
					/>
				)}
			</div>
		</div>
	);
}
