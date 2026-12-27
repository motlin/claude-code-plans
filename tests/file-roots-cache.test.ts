import {mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";
import
{
	clearFileRootsCache,
	FILE_ROOTS_CACHE_TTL_MILLISECONDS,
	resolveConfiguredFileRoots,
	resolveFileAccessRoots,
	resolveFileSearchRoots,
} from "../src/lib/config";
import {openTestDb, type AppDb} from "../src/lib/db/connection";
import * as schema from "../src/lib/db/schema";

let fixtureDirectory: string;
let repositoryRoot: string;
let configPath: string;
let db: AppDb;

beforeEach(() =>
{
	clearFileRootsCache();
	fixtureDirectory = realpathSync(mkdtempSync(join(tmpdir(), "file-roots-cache-")));
	repositoryRoot = join(fixtureDirectory, "repository");
	mkdirSync(
		join(repositoryRoot, ".git"),
		{
			recursive: true,
		},
	);
	configPath = join(fixtureDirectory, "config.json");
	writeFileSync(configPath, JSON.stringify({}));
	db = openTestDb();
	db.index
		.insert(schema.projects)
		.values(
			{
				id: "repository",
				name: "Repository",
				projectPath: repositoryRoot,
				updatedAt: 1,
			},
		)
		.run();
});

afterEach(() =>
{
	vi.useRealTimers();
	vi.unstubAllEnvs();
	db.close();
	rmSync(
		fixtureDirectory,
		{
			recursive: true,
			force: true,
		},
	);
});

describe("file root resolution cache", () =>
{
	it("reuses a recent resolution instead of re-reading the filesystem, and re-resolves once it expires", async () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["Date"],
			},
		);
		const otherRoot = join(fixtureDirectory, "other");
		mkdirSync(
			join(otherRoot, ".git"),
			{
				recursive: true,
			},
		);
		const linkedProject = join(fixtureDirectory, "linked");
		symlinkSync(repositoryRoot, linkedProject);
		db.index
			.insert(schema.projects)
			.values(
				{
					id: "linked",
					name: "Linked",
					projectPath: linkedProject,
					updatedAt: 2,
				},
			)
			.run();
		const first = await resolveFileSearchRoots(db.index, configPath);
		const firstConfigured = await resolveConfiguredFileRoots(configPath, first);

		// Same inputs, different realpath: a cached result keeps the old target, a fresh one follows the link.
		unlinkSync(linkedProject);
		symlinkSync(otherRoot, linkedProject);
		const cached = await resolveFileSearchRoots(db.index, configPath);
		const cachedConfigured = await resolveConfiguredFileRoots(configPath, cached);

		vi.setSystemTime(Date.now() + FILE_ROOTS_CACHE_TTL_MILLISECONDS + 1);
		const expired = await resolveFileSearchRoots(db.index, configPath);

		expect(
			{
				first,
				firstConfigured,
				cached,
				cachedConfigured,
				expired,
			},
		).toStrictEqual(
			{
				first: [repositoryRoot],
				firstConfigured: [repositoryRoot],
				cached: [repositoryRoot],
				cachedConfigured: [repositoryRoot],
				expired: [otherRoot, repositoryRoot],
			},
		);
	});

	it("re-resolves immediately when the indexed projects change", async () =>
	{
		const otherRoot = join(fixtureDirectory, "other");
		mkdirSync(
			join(otherRoot, ".git"),
			{
				recursive: true,
			},
		);
		const before = await resolveFileSearchRoots(db.index, configPath);
		db.index
			.insert(schema.projects)
			.values(
				{
					id: "other",
					name: "Other",
					projectPath: otherRoot,
					updatedAt: 2,
				},
			)
			.run();
		const after = await resolveFileSearchRoots(db.index, configPath);
		// A project nested in another: search keeps only the nested repository, access keeps the outer one.
		const nestedRoot = join(repositoryRoot, "nested");
		mkdirSync(
			join(nestedRoot, ".git"),
			{
				recursive: true,
			},
		);
		db.index
			.insert(schema.projects)
			.values(
				{
					id: "nested",
					name: "Nested",
					projectPath: nestedRoot,
					updatedAt: 3,
				},
			)
			.run();
		const nestedSearch = await resolveFileSearchRoots(db.index, configPath);
		const nestedAccess = await resolveFileAccessRoots(db.index, configPath);

		expect(
			{
				before,
				after,
				nestedSearch,
				nestedAccess,
			},
		).toStrictEqual(
			{
				before: [repositoryRoot],
				after: [otherRoot, repositoryRoot],
				nestedSearch: [otherRoot, nestedRoot],
				nestedAccess: [otherRoot, repositoryRoot],
			},
		);
	});

	it("accesses plain project folders, but never Desktop, Downloads, ~/projects or what holds them", async () =>
	{
		const home = join(fixtureDirectory, "home");
		vi.stubEnv("HOME", home);
		const folder = (...segments: string[]): string =>
		{
			const path = join(home, ...segments);
			mkdirSync(
				path,
				{
					recursive: true,
				},
			);
			return path;
		};
		const desktop = folder("Desktop");
		const downloads = folder("Downloads");
		const projects = folder("projects");
		const plain = folder("plain");
		const plainInDesktop = folder("Desktop", "plain");
		const repositoryInProjects = folder("projects", "repository");
		folder("projects", "repository", ".git");
		const linkedDesktop = join(fixtureDirectory, "linked-desktop");
		symlinkSync(desktop, linkedDesktop);
		const accessRoots = async (...projectPaths: string[]): Promise<string[]> =>
		{
			db.index.delete(schema.projects).run();
			db.index
				.insert(schema.projects)
				.values(
					projectPaths.map((projectPath) => (
					{
						id: projectPath,
						name: "Example",
						projectPath,
						updatedAt: 1,
					})),
				)
				.run();
			return resolveFileAccessRoots(db.index, configPath);
		};

		const actual =
		{
			desktop: await accessRoots(desktop),
			downloads: await accessRoots(downloads),
			projects: await accessRoots(projects),
			// Another letter case: the same folder on a case-insensitive disk, a missing one elsewhere.
			letterCase: await accessRoots(join(home, "desktop"), join(home, "DOWNLOADS"), join(home, "Projects")),
			symlink: await accessRoots(linkedDesktop),
			home: await accessRoots(home),
			homeParent: await accessRoots(fixtureDirectory),
			together: await accessRoots(
				fixtureDirectory,
				home,
				desktop,
				downloads,
				projects,
				linkedDesktop,
				plain,
				plainInDesktop,
				repositoryInProjects,
			),
		};
		// Configured roots and the search roots still take only git repositories.
		const search = await resolveFileSearchRoots(db.index, configPath);
		writeFileSync(
			configPath,
			JSON.stringify(
				{
					file_roots: [plain, repositoryInProjects],
				},
			),
		);
		const configured = await resolveFileAccessRoots(db.index, configPath);

		expect(
			{
				...actual,
				search,
				configured,
			},
		).toStrictEqual(
			{
				desktop: [],
				downloads: [],
				projects: [],
				letterCase: [],
				symlink: [],
				home: [],
				homeParent: [],
				together: [plainInDesktop, plain, repositoryInProjects],
				search: [repositoryInProjects],
				configured: [repositoryInProjects],
			},
		);
	});
});
