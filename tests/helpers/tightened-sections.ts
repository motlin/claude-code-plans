import {readFileSync} from "node:fs";
import {parseCssRules} from "./css-rules";

const TIGHTEN = parseCssRules(readFileSync("src/styles/globals.css", "utf8")).filter(
	(rule) => rule.declarations["--sb-own-mt"] === "calc(4px - var(--sb-row-stack-gap))",
);

/** The keys of the sidebar sections whose label band globals.css tightens, because no rows show right above them. */
export function tightenedSectionKeys(container: HTMLElement): (string | null | undefined)[]
{
	return TIGHTEN.flatMap((rule) => [...container.querySelectorAll(rule.selector)]).map((element) =>
		(element.matches("[data-group-key]") ? element : element.querySelector("[data-group-key]"))?.getAttribute(
			"data-group-key",
		),
	);
}
