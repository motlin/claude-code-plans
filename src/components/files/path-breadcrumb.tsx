import {Fragment} from "react";

const SEGMENT_CLASS =
	"rounded-sm px-0.75 bg-transparent border-0 text-start cursor-default focus-visible:outline-hidden focus-visible:shadow-focus hover:bg-fill-ghost-hover aria-expanded:bg-fill-ghost-selected";
const RULER_TEXT_CLASS = "shrink-0 before:content-[attr(data-text)]";

/**
 * Upstream's Files pane path (`h1`/`hu` with a folder lister): one button per folder and one for the file. The
 * visible row is absolutely positioned, so the invisible ruler under it, which holds no text nodes, sizes the box.
 */
export function PathBreadcrumb({path, shownPath}: {path: string; shownPath: string})
{
	const absolute = shownPath.startsWith("/");
	const labels = shownPath.split("/").filter((label) => label !== "");
	const base = path.slice(0, path.length - shownPath.length);
	const segments = labels.map((label, index) => (
	{
		label,
		path: `${base}${absolute ? "/" : ""}${labels.slice(0, index + 1).join("/")}`,
		isFile: index === labels.length - 1,
	}));
	return (
		<div className="text-body font-normal font-control text-primary flex min-w-0 -mx-0.75 flex-1">
			<span dir="ltr" className="relative -mx-1 -my-1 flex min-w-0 overflow-clip px-1 py-1 whitespace-pre">
				<span aria-hidden="true" className="invisible flex shrink-0">
					{absolute && <span data-text="/" className={`${RULER_TEXT_CLASS} ps-0.75`} />}
					{segments.map((segment) => (
						<span key={segment.path} className="flex shrink-0">
							<span data-text={segment.label} className={`${RULER_TEXT_CLASS} px-0.75`} />
							{!segment.isFile && <span data-text="/" className={RULER_TEXT_CLASS} />}
						</span>
					))}
				</span>
				<span data-file-breadcrumb="" className="absolute inset-1 flex items-baseline">
					{absolute && <span className="shrink-0 ps-0.75 text-secondary">/</span>}
					{segments.map((segment) => (
						<Fragment key={segment.path}>
							<button
								type="button"
								data-breadcrumb-segment=""
								// oxlint-disable-next-line jsx-a11y/role-supports-aria-props -- ARIA 1.3 makes aria-description global, and upstream's segments carry it
								aria-description={segment.path}
								className={`${SEGMENT_CLASS} ${segment.isFile ? "flex shrink-0" : "shrink-0 text-secondary"}`}
							>
								{segment.isFile ? (
									<span
										data-cds="FileName"
										translate="no"
										className="cds-file-name inline-flex whitespace-pre"
									>
										<bdi className="cds-file-name-text text-ellipsis min-w-px shrink-[1e10] [direction:ltr]">
											{segment.label}
										</bdi>
									</span>
								) : (
									segment.label
								)}
							</button>
							{!segment.isFile && (
								<span aria-hidden="true" className="shrink-0 text-secondary">
									/
								</span>
							)}
						</Fragment>
					))}
				</span>
			</span>
		</div>
	);
}
