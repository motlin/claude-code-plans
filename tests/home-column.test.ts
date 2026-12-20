import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";

import {HOME_COLUMN} from "../src/components/home/home-column";

describe("HOME_COLUMN", () =>
{
	it("narrows to upstream's 16px/24px gutters by tile width (tile-slot ≤560px), not by viewport, so the composer is 313+462 at 800px", () =>
	{
		expect(HOME_COLUMN).toBe(
			"mx-auto w-full max-w-[840px] pr-10 pl-8 [@container_tile-slot_(max-width:560px)]:pr-6 [@container_tile-slot_(max-width:560px)]:pl-4",
		);
	});

	it("leaves the home route shell without a phone inset, as the home's tiles host runs flush like a session's", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8");
		expect(/\[data-route-tile-shell="home"\]\s*\{/.test(styles)).toBe(false);
	});
});
