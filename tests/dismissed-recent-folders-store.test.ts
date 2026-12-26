// @vitest-environment jsdom

import {act, renderHook} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import
{
	DISMISSED_RECENT_FOLDERS_STORAGE_KEY,
	clearRecentFolders,
	dismissRecentFolder,
	readDismissedRecentFolders,
	useDismissedRecentFolders,
	visibleRecentProjects,
} from "../src/lib/dismissed-recent-folders-store";
import {installLocalStorage} from "./fake-storage";

function stored(): unknown
{
	const raw = localStorage.getItem(DISMISSED_RECENT_FOLDERS_STORAGE_KEY);
	return raw === null ? null : JSON.parse(raw);
}

describe("dismissed recent folders store", () =>
{
	let storage: ReturnType<typeof installLocalStorage>;

	beforeEach(() =>
	{
		vi.useFakeTimers(
			{
				now: 1000,
			},
		);
		storage = installLocalStorage();
	});

	afterEach(() =>
	{
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("starts empty, stores a dismissal's time and clears only the named folders", () =>
	{
		const initial = readDismissedRecentFolders();
		dismissRecentFolder("/a");
		const dismissed = stored();
		vi.setSystemTime(2000);
		dismissRecentFolder("/b");
		const both = stored();
		clearRecentFolders(["/a"]);
		const cleared = stored();
		const setItem = vi.spyOn(storage, "setItem");
		clearRecentFolders(["/a", "/missing"]);

		expect(
			{
				key: DISMISSED_RECENT_FOLDERS_STORAGE_KEY,
				initial,
				dismissed,
				both,
				cleared,
				noopWrites: setItem.mock.calls,
			},
		).toStrictEqual(
			{
				key: "ccp-dismissed-recent-folders",
				initial: {},
				dismissed:
				{
					"/a": 1000,
				},
				both:
				{
					"/a": 1000,
					"/b": 2000,
				},
				cleared:
				{
					"/b": 2000,
				},
				noopWrites: [],
			},
		);
	});

	it.each([
		["corrupt JSON", "{not json"],
		["the wrong shape", '{"/a":"yesterday"}'],
	])("falls back to empty on %s", (_label, raw) =>
	{
		localStorage.setItem(DISMISSED_RECENT_FOLDERS_STORAGE_KEY, raw);

		expect(readDismissedRecentFolders()).toStrictEqual({});
	});

	it("falls back to empty and keeps working when storage throws", () =>
	{
		const denied = () =>
		{
			throw new Error("denied");
		};
		vi.spyOn(storage, "getItem").mockImplementation(denied);
		vi.spyOn(storage, "setItem").mockImplementation(denied);

		expect(() =>
		{
			dismissRecentFolder("/a");
		}).not.toThrow();
		expect(readDismissedRecentFolders()).toStrictEqual({});
	});

	it("updates every hook instance, including from another tab's storage event", () =>
	{
		const first = renderHook(() => useDismissedRecentFolders());
		const second = renderHook(() => useDismissedRecentFolders());
		const current = () => [first.result.current, second.result.current];

		act(() =>
		{
			dismissRecentFolder("/a");
		});
		const afterLocal = current();

		act(() =>
		{
			localStorage.setItem(DISMISSED_RECENT_FOLDERS_STORAGE_KEY, '{"/b":2000}');
			window.dispatchEvent(
				new StorageEvent(
					"storage",
					{
						key: DISMISSED_RECENT_FOLDERS_STORAGE_KEY,
					},
				),
			);
		});

		expect(
			{
				afterLocal,
				afterStorageEvent: current(),
			},
		).toStrictEqual(
			{
				afterLocal: [
					{
						"/a": 1000,
					},
					{
						"/a": 1000,
					},
				],
				afterStorageEvent: [
					{
						"/b": 2000,
					},
					{
						"/b": 2000,
					},
				],
			},
		);
	});
});

describe("visibleRecentProjects", () =>
{
	it("hides a dismissed folder until a session is created after the dismissal, then reports it stale", () =>
	{
		const project = (projectPath: string | null, lastSessionCreatedAt: number) => (
		{
			projectPath,
			lastSessionCreatedAt,
		});

		expect(
			visibleRecentProjects(
				[
					project("/older", 999),
					project("/same", 1000),
					project("/newer", 1001),
					project("/untouched", 1),
					project(null, 1),
				],
				{
					"/older": 1000,
					"/same": 1000,
					"/newer": 1000,
					"/unlisted": 1000,
				},
			),
		).toStrictEqual(
			{
				visible: [project("/newer", 1001), project("/untouched", 1), project(null, 1)],
				stale: ["/newer"],
			},
		);
	});
});
