import {readFileSync} from "node:fs";
import {describe, expect, it} from "vite-plus/test";

describe("home route shell", () =>
{
	it("leaves the home route shell without a phone inset, as the home's tiles host runs flush like a session's", () =>
	{
		const styles = readFileSync("src/styles/globals.css", "utf8");
		expect(/\[data-route-tile-shell="home"\]\s*\{/.test(styles)).toBe(false);
	});
});
