import {describe, expect, it} from "vite-plus/test";
import {scriptPhaseTitles} from "../src/lib/workflow-script-meta";

describe("scriptPhaseTitles", () =>
{
	it.each([
		[
			"string and plain template titles, in order",
			"export const meta = {name: 'x', 'phases': [{title: 'Plan'}, {detail: 'd', title: `Land`}]}\nawait agent('p')\nreturn 1",
			["Plan", "Land"],
		],
		[
			"only the titles that are literal strings",
			"export const meta = {phases: [{title: 'Plan'}, {title: `Land ${n}`}, {title: 7}, {[title]: 'Key'}, {detail: 'd'}, ...more, , make()]}",
			["Plan"],
		],
		["none for a meta without phases", "export const meta = {name: 'x'}", []],
		["none for computed phases", "export const meta = {phases: titles.map((title) => ({title}))}", []],
		["none for a computed meta", "export const meta = make()", []],
		["none for another first export", "export const other = {phases: [{title: 'Plan'}]}", []],
		["none for a meta that isn't exported", "const meta = {phases: [{title: 'Plan'}]}", []],
		[
			"none for a meta after the first statement",
			"agent('p')\nexport const meta = {phases: [{title: 'Plan'}]}",
			[],
		],
		["none for a syntax error", "export const meta = {phases: [{title: 'Plan'}]", []],
		["none for an empty script", "", []],
	])("reads %s", (_, source, titles) =>
	{
		expect(scriptPhaseTitles(source)).toStrictEqual(titles);
	});
});
