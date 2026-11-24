// @vitest-environment jsdom

import {renderHook} from "@testing-library/react";
import {beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {RAIL_NO_CONNECTORS_KEY, useRememberedConnectors} from "../src/lib/rail-no-connectors";
import {installLocalStorage} from "./fake-storage";

function seed(map: Record<string, unknown>)
{
	localStorage.setItem(RAIL_NO_CONNECTORS_KEY, JSON.stringify(map));
}

function stored(): unknown
{
	const raw = localStorage.getItem(RAIL_NO_CONNECTORS_KEY);
	return raw === null ? null : JSON.parse(raw);
}

interface Props
{
	sessionId: string;
	count: number | null;
	trusted: boolean;
}

function renderMemory(initial: Props)
{
	return renderHook(
		({sessionId, count, trusted}: Props) => useRememberedConnectors(sessionId, count, trusted),
		{
			initialProps: initial,
		},
	);
}

beforeEach(() =>
{
	installLocalStorage();
	vi.spyOn(Date, "now").mockReturnValue(9);
});

describe("useRememberedConnectors", () =>
{
	it("remembers nothing with empty storage", () =>
	{
		expect(
			renderMemory(
				{
					sessionId: "s1",
					count: null,
					trusted: false,
				},
			).result.current,
		).toBeUndefined();
	});

	it("reads the session's entry, else the last: fallback, the session's winning", () =>
	{
		seed(
			{
				s1:
				{
					none: true,
					at: 1,
				},
				s2:
				{
					none: false,
					at: 2,
				},
				"last:":
				{
					none: true,
					at: 1,
				},
			},
		);
		const read = (sessionId: string) =>
			renderMemory(
				{
					sessionId,
					count: null,
					trusted: false,
				},
			).result.current;

		expect(
			{
				s1: read("s1"),
				s2: read("s2"),
				unseen: read("s3"),
			},
		).toStrictEqual(
			{
				s1:
				{
					none: true,
					at: 1,
				},
				s2:
				{
					none: false,
					at: 2,
				},
				unseen:
				{
					none: true,
					at: 1,
				},
			},
		);
	});

	it("ignores an entry whose count is not a number, but reads one without a count", () =>
	{
		const read = (entry: Record<string, unknown>) =>
		{
			seed(
				{
					s1: entry,
				},
			);
			return renderMemory(
				{
					sessionId: "s1",
					count: null,
					trusted: false,
				},
			).result.current;
		};

		expect(
			{
				invalidCount: read(
					{
						none: true,
						count: "x",
						at: 1,
					},
				),
				noCount: read(
					{
						none: true,
						at: 1,
					},
				),
			},
		).toStrictEqual(
			{
				invalidCount: undefined,
				noCount:
				{
					none: true,
					at: 1,
				},
			},
		);
	});

	it("keeps the entry it mounted with, and writes a known count to the session and last: keys", () =>
	{
		seed(
			{
				s1:
				{
					none: true,
					at: 1,
				},
			},
		);
		const hook = renderMemory(
			{
				sessionId: "s1",
				count: null,
				trusted: false,
			},
		);
		hook.rerender(
			{
				sessionId: "s1",
				count: 3,
				trusted: false,
			},
		);

		expect(
			{
				remembered: hook.result.current,
				stored: stored(),
			},
		).toStrictEqual(
			{
				remembered:
				{
					none: true,
					at: 1,
				},
				stored:
				{
					s1:
					{
						none: false,
						count: 3,
						at: 9,
					},
					"last:":
					{
						none: false,
						count: 3,
						at: 9,
					},
				},
			},
		);
	});

	it("writes a zero count only once it is trusted, and never a null count", () =>
	{
		const hook = renderMemory(
			{
				sessionId: "s1",
				count: null,
				trusted: true,
			},
		);
		const afterNull = stored();
		hook.rerender(
			{
				sessionId: "s1",
				count: 0,
				trusted: false,
			},
		);
		const afterUntrusted = stored();
		hook.rerender(
			{
				sessionId: "s1",
				count: 0,
				trusted: true,
			},
		);

		expect(
			{
				afterNull,
				afterUntrusted,
				afterTrusted: stored(),
			},
		).toStrictEqual(
			{
				afterNull: null,
				afterUntrusted: null,
				afterTrusted:
				{
					s1:
					{
						none: true,
						count: 0,
						at: 9,
					},
					"last:":
					{
						none: true,
						count: 0,
						at: 9,
					},
				},
			},
		);
	});
});
