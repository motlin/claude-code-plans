import {describe, expect, it} from "vite-plus/test";
import
{
	STALE_CHUNK_GUARD_MS,
	STALE_CHUNK_RELOAD_KEY,
	createStaleChunkReloader,
	installStaleChunkReload,
	isStaleChunkError,
	staleChunkFile,
	type StaleChunkReloadDeps,
	type StaleChunkReloader,
} from "../src/lib/stale-chunk-reload";

function memoryStorage(): Storage &
{
	entries: Map<string, string>;
}
{
	const entries = new Map<string, string>();
	return {
		entries,
		get length()
		{
			return entries.size;
		},
		clear: () =>
		{
			entries.clear();
		},
		getItem: (key) => entries.get(key) ?? null,
		key: (index) => [...entries.keys()][index] ?? null,
		removeItem: (key) =>
		{
			entries.delete(key);
		},
		setItem: (key, value) =>
		{
			entries.set(key, value);
		},
	};
}

interface Harness
{
	target: EventTarget;
	storage: ReturnType<typeof memoryStorage>;
	reloads: number[];
	clock:
	{
		now: number;
	};
	server:
	{
		up: boolean;
	};
	deps: StaleChunkReloadDeps;
	reloader: StaleChunkReloader;
}

function harness(): Harness
{
	const target = new EventTarget();
	const storage = memoryStorage();
	const reloads: number[] = [];
	const clock =
	{
		now: 1_000_000,
	};
	const server =
	{
		up: true,
	};
	const deps: StaleChunkReloadDeps =
	{
		storage: () => storage,
		reload: () =>
		{
			reloads.push(clock.now);
		},
		now: () => clock.now,
		serverAnswers: async () => Promise.resolve(server.up),
	};
	return {
		target,
		storage,
		reloads,
		clock,
		server,
		deps,
		reloader: createStaleChunkReloader(deps),
	};
}

/** Lets the request that asks whether the server answers settle. */
async function settle(): Promise<void>
{
	await new Promise((resolve) =>
	{
		setTimeout(resolve, 0);
	});
}

function preloadError(target: EventTarget, message: string): Event
{
	const event = Object.assign(
		new Event(
			"vite:preloadError",
			{
				cancelable: true,
			},
		),
		{
			payload: new TypeError(message),
		},
	);
	target.dispatchEvent(event);
	return event;
}

const STALE =
	"Failed to fetch dynamically imported module: https://plans.m4.notlin.com/assets/tool-approval-notify-tip-PCUCVhl8.js";

describe("isStaleChunkError", () =>
{
	it("recognizes each browser's failed dynamic import message and names its file when the message has one", () =>
	{
		const messages = [
			STALE,
			"Importing a module script failed.",
			"error loading dynamically imported module: https://x/assets/a.js",
			"Unable to preload CSS for https://x/assets/a.css",
			"Something else broke",
		];
		expect(
			messages.map((message) => (
			{
				stale: isStaleChunkError(new TypeError(message)),
				file: staleChunkFile(new TypeError(message)),
			})),
		).toStrictEqual([
			{
				stale: true,
				file: "https://plans.m4.notlin.com/assets/tool-approval-notify-tip-PCUCVhl8.js",
			},
			{
				stale: true,
				file: undefined,
			},
			{
				stale: true,
				file: "https://x/assets/a.js",
			},
			{
				stale: true,
				file: "https://x/assets/a.css",
			},
			{
				stale: false,
				file: undefined,
			},
		]);
	});

	it("ignores non-errors", () =>
	{
		expect([isStaleChunkError(undefined), isStaleChunkError(STALE)]).toStrictEqual([false, false]);
	});
});

describe("installStaleChunkReload", () =>
{
	it("reloads exactly once on a preload error, leaving the throw for the part to show until the page goes", async () =>
	{
		const {target, storage, reloads, clock, reloader} = harness();
		installStaleChunkReload(target, reloader);

		const event = preloadError(target, STALE);
		await settle();

		expect(
			{
				prevented: event.defaultPrevented,
				reloads,
				flag: storage.entries.get(STALE_CHUNK_RELOAD_KEY),
			},
		).toStrictEqual(
			{
				prevented: false,
				reloads: [clock.now],
				flag: String(clock.now),
			},
		);
	});

	it("does not reload again for a second error within the guard window", async () =>
	{
		const {target, reloads, clock, reloader} = harness();
		installStaleChunkReload(target, reloader);
		preloadError(target, STALE);
		await settle();
		clock.now += STALE_CHUNK_GUARD_MS - 1;

		const second = preloadError(target, STALE);
		await settle();

		expect(
			{
				prevented: second.defaultPrevented,
				reloads: reloads.length,
			},
		).toStrictEqual(
			{
				prevented: false,
				reloads: 1,
			},
		);
	});

	it("reloads again once the guard window has passed", async () =>
	{
		const {target, reloads, clock, reloader} = harness();
		installStaleChunkReload(target, reloader);
		preloadError(target, STALE);
		await settle();
		clock.now += STALE_CHUNK_GUARD_MS;

		preloadError(target, STALE);
		await settle();

		expect(reloads.length).toBe(2);
	});

	it("reloads on an unhandled rejection from a bare dynamic import", async () =>
	{
		const {target, reloads, reloader} = harness();
		installStaleChunkReload(target, reloader);
		const event = Object.assign(
			new Event(
				"unhandledrejection",
				{
					cancelable: true,
				},
			),
			{
				reason: new TypeError(STALE),
			},
		);

		target.dispatchEvent(event);
		await settle();

		expect(
			{
				prevented: event.defaultPrevented,
				reloads: reloads.length,
			},
		).toStrictEqual(
			{
				prevented: false,
				reloads: 1,
			},
		);
	});

	it("leaves unrelated rejections alone", async () =>
	{
		const {target, reloads, reloader} = harness();
		installStaleChunkReload(target, reloader);
		const event = Object.assign(
			new Event(
				"unhandledrejection",
				{
					cancelable: true,
				},
			),
			{
				reason: new Error("network down"),
			},
		);

		target.dispatchEvent(event);
		await settle();

		expect(
			{
				prevented: event.defaultPrevented,
				reloads: reloads.length,
			},
		).toStrictEqual(
			{
				prevented: false,
				reloads: 0,
			},
		);
	});

	it("never reloads when the guard flag cannot be stored, so it cannot loop", async () =>
	{
		const {target, reloads, deps} = harness();
		installStaleChunkReload(
			target,
			createStaleChunkReloader(
				{
					...deps,
					storage: () =>
					{
						throw new Error("SecurityError");
					},
				},
			),
		);

		const event = preloadError(target, STALE);
		await settle();

		expect(
			{
				prevented: event.defaultPrevented,
				reloads: reloads.length,
			},
		).toStrictEqual(
			{
				prevented: false,
				reloads: 0,
			},
		);
	});

	it.each(["after the server is known to be down", "before the request to the server settles"])(
		"keeps the page while the server is down, then reloads once when the event stream connects %s",
		async (when) =>
		{
			const {target, storage, reloads, clock, server, reloader} = harness();
			installStaleChunkReload(target, reloader);
			server.up = false;

			preloadError(target, STALE);
			preloadError(target, STALE);
			if (when === "after the server is known to be down")
			{
				await settle();
				preloadError(target, STALE);
				await settle();
			}
			const whileDown =
			{
				reloads: [...reloads],
				flag: storage.entries.get(STALE_CHUNK_RELOAD_KEY),
			};
			clock.now += 1;
			server.up = true;
			reloader.streamConnected();
			await settle();
			reloader.streamConnected();
			await settle();

			expect(
				{
					whileDown,
					reloads,
					flag: storage.entries.get(STALE_CHUNK_RELOAD_KEY),
				},
			).toStrictEqual(
				{
					whileDown:
					{
						reloads: [],
						flag: undefined,
					},
					reloads: [clock.now],
					flag: String(clock.now),
				},
			);
		},
	);

	it("does not reload when the event stream connects with no failed chunk", async () =>
	{
		const {reloads, reloader} = harness();

		reloader.streamConnected();
		await settle();

		expect(reloads).toStrictEqual([]);
	});

	it("stops listening once uninstalled", async () =>
	{
		const {target, reloads, reloader} = harness();
		const uninstall = installStaleChunkReload(target, reloader);
		uninstall();

		preloadError(target, STALE);
		await settle();

		expect(reloads.length).toBe(0);
	});
});
