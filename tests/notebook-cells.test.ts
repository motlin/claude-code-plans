import {describe, expect, it} from "vite-plus/test";
import {notebookCells, notebookCopyText} from "../src/lib/notebook-cells";

const CLOSED = '<cell id="a">x</cell id="a">';

describe("notebookCells (upstream pN)", () =>
{
	it("reads each cell's source, language and output, and gives up on anything else", () =>
	{
		expect(
			{
				cells: notebookCells(
					"/tmp/fake.IPYNB",
					'<cell id="a"><cell_type>markdown</cell_type># T</cell id="a">\n<cell id="b">\n  x = 1\n</cell id="b">\n1\n<cell id="c"><language>R</language>y</cell id="c">',
				),
				otherFile: notebookCells("/tmp/fake.py", CLOSED),
				otherResult: notebookCells("/tmp/fake.ipynb", `1\t${CLOSED}`),
				unclosed: notebookCells("/tmp/fake.ipynb", `${CLOSED}\n<cell id="b">y`),
				cutInSource: notebookCells("/tmp/fake.ipynb", `${CLOSED}\n<cell id="b">y\nz\n... (12 more lines)`),
				cutInOutput: notebookCells("/tmp/fake.ipynb", `${CLOSED}\n1\n... (12 more lines)`),
			},
		).toStrictEqual(
			{
				cells:
				{
					cells: [
						{
							id: "a",
							source: "# T",
							language: "markdown",
							output: "",
						},
						{
							id: "b",
							source: "  x = 1",
							language: undefined,
							output: "1",
						},
						{
							id: "c",
							source: "y",
							language: "r",
							output: "",
						},
					],
					more: undefined,
				},
				otherFile: null,
				otherResult: null,
				unclosed: null,
				cutInSource:
				{
					cells: [
						{
							id: "a",
							source: "x",
							language: undefined,
							output: "",
						},
						{
							id: "b",
							source: "y\nz",
							language: undefined,
							output: "",
						},
					],
					more: "... (12 more lines)",
				},
				cutInOutput:
				{
					cells: [
						{
							id: "a",
							source: "x",
							language: undefined,
							output: "1",
						},
					],
					more: "... (12 more lines)",
				},
			},
		);
	});
});

describe("notebookCopyText (upstream he)", () =>
{
	it("joins sources and outputs without escape codes or blank entries", () =>
	{
		expect(
			notebookCopyText([
				{
					id: "a",
					source: "x",
					language: undefined,
					output: "\u001b[31mred\u001b[0m",
				},
				{
					id: "b",
					source: "",
					language: undefined,
					output: "",
				},
			]),
		).toStrictEqual("x\nred");
	});
});
