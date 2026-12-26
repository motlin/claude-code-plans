import {beforeEach, describe, expect, it, vi} from "vite-plus/test";

import
{
	dropFileContext,
	FILE_CONTEXT_MIME,
	fileContextAccepts,
	startFileContextDrag,
} from "../src/lib/file-context-drag";

const OWNER = "alice-session";
const MARKED =
{
	dataTransfer:
	{
		types: [FILE_CONTEXT_MIME],
	},
};

function stubPointer(coarse: boolean): void
{
	vi.stubGlobal("matchMedia", (query: string) => (
	{
		matches: coarse && query === "(pointer: coarse)",
	}));
}

function startDrag()
{
	const source = new EventTarget();
	const setData = vi.fn<DataTransfer["setData"]>();
	const preventDefault = vi.fn<() => void>();
	const attach = vi.fn<() => void>();
	const dataTransfer =
	{
		setData,
		effectAllowed: "uninitialized" as DataTransfer["effectAllowed"],
	};
	startFileContextDrag(
		{
			dataTransfer,
			currentTarget: source,
			preventDefault,
		},
		OWNER,
		["/workspace/a.ts"],
		attach,
	);
	return {
		source,
		attach,
		started: () => (
		{
			data: setData.mock.calls,
			effectAllowed: dataTransfer.effectAllowed,
			prevented: preventDefault.mock.calls.length,
			accepted: fileContextAccepts(MARKED, OWNER),
		}),
	};
}

beforeEach(() =>
{
	dropFileContext();
	stubPointer(false);
	return () =>
	{
		vi.unstubAllGlobals();
	};
});

describe("file context drag", () =>
{
	it("marks the drag, is accepted only by its owner with the marker, and attaches once on drop", () =>
	{
		const {attach, started} = startDrag();
		const start = started();
		const otherOwner = fileContextAccepts(MARKED, "bob-session");
		const unmarked = fileContextAccepts(
			{
				dataTransfer:
				{
					types: ["text/plain"],
				},
			},
			OWNER,
		);
		dropFileContext();
		const afterDrop = fileContextAccepts(MARKED, OWNER);
		dropFileContext();
		expect(
			{
				start,
				otherOwner,
				unmarked,
				afterDrop,
				attached: attach.mock.calls,
			},
		).toStrictEqual(
			{
				start:
				{
					data: [["application/x-claude-file-context", "1"]],
					effectAllowed: "copy",
					prevented: 0,
					accepted: true,
				},
				otherOwner: false,
				unmarked: false,
				afterDrop: false,
				attached: [[]],
			},
		);
	});

	it("refuses to start on a coarse pointer", () =>
	{
		stubPointer(true);
		expect(startDrag().started()).toStrictEqual(
			{
				data: [],
				effectAllowed: "uninitialized",
				prevented: 1,
				accepted: false,
			},
		);
	});

	it("forgets the files when the drag ends without a drop", () =>
	{
		const {source, attach} = startDrag();
		source.dispatchEvent(new Event("dragend"));
		const accepted = fileContextAccepts(MARKED, OWNER);
		dropFileContext();
		expect(
			{
				accepted,
				attached: attach.mock.calls,
			},
		).toStrictEqual(
			{
				accepted: false,
				attached: [],
			},
		);
	});
});
