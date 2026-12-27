import {expect, it} from "vite-plus/test";
import {projectsBySlowestFile} from "../scripts/vitest-sequencer";

it("runs the project with the slowest file first, whatever its total, and keeps the order of ties and unmeasured ones", () =>
{
	expect(
		projectsBySlowestFile([
			{
				project: "many-small",
				durationMs: 60,
			},
			{
				project: "many-small",
				durationMs: 60,
			},
			{
				project: "unmeasured-first",
				durationMs: 0,
			},
			{
				project: "one-slow",
				durationMs: 5,
			},
			{
				project: "one-slow",
				durationMs: 100,
			},
			{
				project: "unmeasured-second",
				durationMs: 0,
			},
		]),
	).toStrictEqual(["one-slow", "many-small", "unmeasured-first", "unmeasured-second"]);
});
