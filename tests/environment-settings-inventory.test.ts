import {readFileSync, globSync} from "node:fs";
import {relative, resolve} from "node:path";
import {describe, expect, it} from "vite-plus/test";

const ROOT = resolve(import.meta.dirname, "..");

// Operational/runtime context only. User-facing policy belongs in config.json
// and /settings; adding another environment read must update this audited list.
const EXPECTED_ENVIRONMENT_READS = [
	"src/lib/api/client.ts:PORT",
	"src/lib/config.ts:XDG_CONFIG_HOME",
	"src/lib/db/connection.ts:VITEST",
	"src/lib/db/connection.ts:XDG_CACHE_HOME",
	"src/lib/perf/field-sink.ts:CCB_PERF_LOG",
	"src/lib/perf/server-timing.ts:CCB_PERF_LOG",
	"src/lib/reviews.ts:PORT",
	"src/lib/sse-broadcast.ts:CCB_PERF_LOG",
	"src/lib/login-shell.ts:SHELL",
	"src/routes/api/capabilities.ts:PATH",
];

const EXPECTED_INJECTED_RUNTIME_READS = [
	// The CLI's config dir, which holds the .claude.json the permission mode consent reads and writes.
	"src/lib/cli-global-config.ts:CLAUDE_CONFIG_DIR",
	// The CLI skips its Auto start fallback in a remote session; the composer defaults mirror that for the home chin.
	"src/lib/composer-state-server.ts:CLAUDE_CODE_REMOTE",
	"src/lib/herdr/socket-path.ts:HERDR_SESSION",
	"src/lib/herdr/socket-path.ts:HERDR_SOCKET_PATH",
	"src/lib/herdr/socket-path.ts:HOME",
	"src/lib/herdr/socket-path.ts:XDG_CONFIG_HOME",
	// The process title scripts/server.sh passes, so its tests can give their servers titles no real server has.
	"src/lib/server-process-title.ts:SERVER_TITLE",
	// The CLI's own fast-mode switch, read from the env a launched CLI inherits to mirror its blocked row.
	"src/lib/session-fast-mode.ts:CLAUDE_CODE_DISABLE_FAST_MODE",
	"src/lib/terminal-host/selection.ts:TMUX",
];

describe("environment settings inventory", () =>
{
	it("keeps application policy out of environment-only switches", () =>
	{
		const reads: string[] = [];
		for (const path of globSync(
			"src/**/*.{ts,tsx}",
			{
				cwd: ROOT,
			},
		))
		{
			const source = readFileSync(resolve(ROOT, path), "utf8");
			for (const match of source.matchAll(/process\.env\["([A-Z0-9_]+)"\]/g))
			{
				reads.push(`${relative(ROOT, resolve(ROOT, path))}:${match[1]}`);
			}
		}

		expect(reads.toSorted()).toStrictEqual(EXPECTED_ENVIRONMENT_READS.toSorted());
	});

	it("documents injected Herdr runtime context and build-time context", () =>
	{
		const injectedReads: string[] = [];
		for (const path of globSync(
			"src/**/*.{ts,tsx}",
			{
				cwd: ROOT,
			},
		))
		{
			const source = readFileSync(resolve(ROOT, path), "utf8");
			for (const match of source.matchAll(/(?<!process\.)\benv\["([A-Z0-9_]+)"\]/g))
			{
				injectedReads.push(`${relative(ROOT, resolve(ROOT, path))}:${match[1]}`);
			}
		}

		expect(
			{
				injectedReads: injectedReads.toSorted(),
				developmentBuildReads: readFileSync(resolve(ROOT, "src/routes/__root.tsx"), "utf8").match(
					/import\.meta\.env\.DEV/g,
				)?.length,
				processEnvironmentPassThrough: readFileSync(resolve(ROOT, "src/lib/cli-runner.ts"), "utf8").includes(
					"...process.env",
				),
			},
		).toStrictEqual(
			{
				injectedReads: EXPECTED_INJECTED_RUNTIME_READS.toSorted(),
				developmentBuildReads: 1,
				processEnvironmentPassThrough: true,
			},
		);
	});
});
