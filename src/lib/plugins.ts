import {readdir, readFile, lstat, stat} from "node:fs/promises";
import {dirname, join, resolve} from "node:path";
import {homedir} from "node:os";
import {parseJsonText} from "./json-text";
import {toLenient} from "./lenient-schema";
import {extractTitle} from "./markdown-utils.server.js";
import {resolveProjectName} from "./memory.js";
import {nonEmpty} from "./non-empty";
import {readJson, warnOnce} from "./read-json";
import {PluginInstallSchema} from "./schemas";
import {z} from "zod";

export interface FileTreeNode
{
	path: string;
	children?: FileTreeNode[];
}

interface PluginFile
{
	filename: string;
	name: string;
	description: string;
	type: "agent" | "command" | "skill" | "reference" | "example";
	frontmatter: Record<string, string>;
}

interface PluginSkill
{
	dirname: string;
	name: string;
	description: string;
	skillFile: PluginFile;
	references: PluginFile[];
	examples: PluginFile[];
}

export interface PluginInfo
{
	id: string;
	name: string;
	version: string;
	versionKind: "commit" | "release";
	description: string;
	author: string;
	marketplace: string;
	installPath: string;
	agents: PluginFile[];
	commands: PluginFile[];
	skills: PluginSkill[];
}

export interface UserCommandGroup
{
	source: string;
	sourceName: string;
	commands: PluginFile[];
}

export function parseFrontmatter(content: string):
{
	frontmatter: Record<string, string>;
	body: string;
}
{
	const frontmatter: Record<string, string> = {};
	if (!content.startsWith("---"))
		return {
			frontmatter,
			body: content,
		};

	const endIdx = content.indexOf("\n---", 3);
	if (endIdx === -1)
		return {
			frontmatter,
			body: content,
		};

	const fmBlock = content.slice(4, endIdx);
	for (const line of fmBlock.split("\n"))
	{
		const colonIdx = line.indexOf(":");
		if (colonIdx === -1) continue;
		const key = line.slice(0, colonIdx).trim();
		const value = line.slice(colonIdx + 1).trim();
		if (key) frontmatter[key] = value;
	}

	const body = content.slice(endIdx + 4).trimStart();
	return {
		frontmatter,
		body,
	};
}

async function readMdFiles(dir: string, type: PluginFile["type"]): Promise<PluginFile[]>
{
	let entries: string[];
	try
	{
		entries = await readdir(dir);
	}
	catch
	{
		return [];
	}

	const mdFiles = entries.filter((f) => f.endsWith(".md"));
	const files: PluginFile[] = [];

	for (const filename of mdFiles)
	{
		try
		{
			const content = await readFile(join(dir, filename), "utf-8");
			const {frontmatter} = parseFrontmatter(content);
			const name = nonEmpty(frontmatter["name"]) ?? (await extractTitle(join(dir, filename), filename));
			const description = frontmatter["description"] ?? "";
			files.push(
				{
					filename,
					name,
					description,
					type,
					frontmatter,
				},
			);
		}
		catch
		{
			// skip unreadable files
		}
	}

	return files;
}

async function scanSkills(skillsDir: string): Promise<PluginSkill[]>
{
	let dirs: string[];
	try
	{
		dirs = await readdir(skillsDir);
	}
	catch
	{
		return [];
	}

	const skills: PluginSkill[] = [];

	for (const dirname of dirs)
	{
		const skillPath = join(skillsDir, dirname);
		try
		{
			const s = await stat(skillPath);
			if (!s.isDirectory()) continue;
		}
		catch
		{
			continue;
		}

		const skillMdPath = join(skillPath, "SKILL.md");
		let content: string;
		try
		{
			content = await readFile(skillMdPath, "utf-8");
		}
		catch
		{
			continue;
		}

		const {frontmatter} = parseFrontmatter(content);
		const name = nonEmpty(frontmatter["name"]) ?? dirname;
		const description = frontmatter["description"] ?? "";
		const skillFile: PluginFile =
		{
			filename: "SKILL.md",
			name,
			description,
			type: "skill",
			frontmatter,
		};

		const references = await readMdFiles(join(skillPath, "references"), "reference");
		const examples = await readMdFiles(join(skillPath, "examples"), "example");

		skills.push(
			{
				dirname,
				name,
				description,
				skillFile,
				references,
				examples,
			},
		);
	}

	return skills;
}

export function extractMarketplace(pluginId: string): string
{
	const atIdx = pluginId.indexOf("@");
	if (atIdx === -1) return "unknown";
	return pluginId.slice(atIdx + 1);
}

export function getPluginVersionKind(version: string): PluginInfo["versionKind"]
{
	return /^[0-9a-f]{7,40}$/i.test(version) ? "commit" : "release";
}

/**
 * The install fields the app reads. Parsing only these keeps a plugin listed when Claude Code changes any other field;
 * the strict schema's disk-validation test reports that drift.
 */
const RuntimePluginInstallSchema = toLenient(
	PluginInstallSchema.pick(
		{
			installPath: true,
			version: true,
		},
	),
);

export type PluginInstall = z.infer<typeof RuntimePluginInstallSchema>;

const PluginRegistrySchema = z.object(
	{
		plugins: z.record(z.string(), z.unknown()),
	},
);

/** Only the plugin switches of a settings file, so a problem elsewhere in the file turns no plugin off. */
const EnabledPluginsSettingsSchema = z.object(
	{
		enabledPlugins: z.record(z.string(), z.unknown()).catch({}),
	},
);

/** The plugin.json fields listPlugins shows; a field of the wrong type reads as absent. */
const PluginJsonSchema = z.object(
	{
		name: z.string().optional().catch(undefined),
		version: z.string().optional().catch(undefined),
		description: z.string().optional().catch(undefined),
		author: z
			.object(
				{
					name: z.string().optional().catch(undefined),
				},
			)
			.optional()
			.catch(undefined),
	},
);

/**
 * The first usable install of each plugin in `plugins/installed_plugins.json`, by plugin id. Each entry parses on its
 * own, so an unusable one hides only itself.
 */
export async function readPluginInstalls(claudeDir: string): Promise<Map<string, PluginInstall>>
{
	const path = join(claudeDir, "plugins", "installed_plugins.json");
	const installs = new Map<string, PluginInstall>();
	const raw = await readJson(path);
	if (raw === undefined) return installs;
	const registry = PluginRegistrySchema.safeParse(raw);
	if (!registry.success)
	{
		warnOnce(`No plugins map in ${path}; reading it as missing.`);
		return installs;
	}
	for (const [id, entries] of Object.entries(registry.data.plugins))
	{
		const install = (Array.isArray(entries) ? entries : [])
			.map((entry) => RuntimePluginInstallSchema.safeParse(entry).data)
			.find((parsed) => parsed !== undefined);
		if (install === undefined) warnOnce(`Skipping plugin ${id}: ${path} lists no usable install of it.`);
		else installs.set(id, install);
	}
	return installs;
}

async function readEnabledPluginsSetting(path: string): Promise<Record<string, unknown>>
{
	return EnabledPluginsSettingsSchema.safeParse(await readJson(path)).data?.enabledPlugins ?? {};
}

/**
 * The installs Claude Code loads: those `enabledPlugins` sets to true. For a session in `cwd` that folder's
 * .claude/settings.local.json overrides its .claude/settings.json, which overrides the user's settings.json.
 */
export async function readEnabledPluginInstalls(claudeDir: string, cwd?: string): Promise<Map<string, PluginInstall>>
{
	const paths = [
		join(claudeDir, "settings.json"),
		...(cwd === undefined
			? []
			: [join(cwd, ".claude", "settings.json"), join(cwd, ".claude", "settings.local.json")]),
	];
	const enabled = new Map(
		(await Promise.all(paths.map(readEnabledPluginsSetting))).flatMap((setting) => Object.entries(setting)),
	);
	return new Map([...(await readPluginInstalls(claudeDir))].filter(([id]) => enabled.get(id) === true));
}

async function readPluginJson(installPath: string): Promise<z.infer<typeof PluginJsonSchema>>
{
	try
	{
		const raw = await readFile(join(installPath, ".claude-plugin", "plugin.json"), "utf-8");
		return PluginJsonSchema.safeParse(parseJsonText(raw)).data ?? {};
	}
	catch
	{
		return {};
	}
}

function pluginName(id: string, pluginJson: z.infer<typeof PluginJsonSchema>): string
{
	return nonEmpty(pluginJson.name) ?? nonEmpty(id.split("@")[0]) ?? id;
}

/** The name Claude Code knows a plugin by: plugin.json `name`, else the id before `@marketplace`. */
export async function readPluginName(id: string, installPath: string): Promise<string>
{
	return pluginName(id, await readPluginJson(installPath));
}

export async function listPlugins(claudeDir: string = join(homedir(), ".claude")): Promise<PluginInfo[]>
{
	const plugins: PluginInfo[] = [];

	for (const [id, install] of await readPluginInstalls(claudeDir))
	{
		const pluginJson = await readPluginJson(install.installPath);

		const agents = await readMdFiles(join(install.installPath, "agents"), "agent");
		const commands = await readMdFiles(join(install.installPath, "commands"), "command");
		const skills = await scanSkills(join(install.installPath, "skills"));

		const version = nonEmpty(pluginJson.version) ?? install.version;

		plugins.push(
			{
				id,
				name: pluginName(id, pluginJson),
				version,
				versionKind: getPluginVersionKind(version),
				description: pluginJson.description ?? "",
				author: pluginJson.author?.name ?? "",
				marketplace: extractMarketplace(id),
				installPath: install.installPath,
				agents,
				commands,
				skills,
			},
		);
	}

	plugins.sort((a, b) => a.name.localeCompare(b.name));
	return plugins;
}

export interface ProjectCommandSource
{
	id: string;
	projectPath: string | null;
}

function projectCommandsDir(projectPath: string): string
{
	return join(projectPath, ".claude", "commands");
}

export async function listUserCommands(projects: readonly ProjectCommandSource[]): Promise<UserCommandGroup[]>
{
	const globalDir = join(homedir(), ".claude", "commands");
	const globalCmds = await readMdFiles(globalDir, "command");

	const groups: UserCommandGroup[] = [];
	if (globalCmds.length > 0)
	{
		groups.push(
			{
				source: "global",
				sourceName: "Global",
				commands: globalCmds,
			},
		);
	}

	for (const project of projects)
	{
		if (project.projectPath === null) continue;
		const cmds = await readMdFiles(projectCommandsDir(project.projectPath), "command");
		if (cmds.length > 0)
		{
			const projectName = await resolveProjectName(project.id, project.projectPath);
			groups.push(
				{
					source: project.id,
					sourceName: projectName,
					commands: cmds,
				},
			);
		}
	}

	return groups;
}

export async function readPluginFileContent(installPath: string, ...pathSegments: string[]): Promise<string | null>
{
	for (const seg of pathSegments)
	{
		if (seg.includes("..")) return null;
	}

	try
	{
		const filePath = join(installPath, ...pathSegments);
		return await readFile(filePath, "utf-8");
	}
	catch
	{
		return null;
	}
}

export async function readUserCommandContent(
	source: string,
	filename: string,
	projectPath: string | null = null,
): Promise<string | null>
{
	if (filename.includes("..") || filename.includes("/") || !filename.endsWith(".md")) return null;

	let dir: string;
	if (source === "global")
	{
		dir = join(homedir(), ".claude", "commands");
	}
	else
	{
		if (source.includes("..") || source.includes("/") || projectPath === null) return null;
		dir = projectCommandsDir(projectPath);
	}

	const filePath = resolve(dir, filename);
	if (dirname(filePath) !== resolve(dir)) return null;

	try
	{
		return await readFile(filePath, "utf-8");
	}
	catch
	{
		return null;
	}
}

const EXCLUDED_DIRS = new Set(["node_modules", ".git", "__pycache__", ".venv"]);

export async function scanPluginTree(rootPath: string, relativePath = ""): Promise<FileTreeNode | null>
{
	let entries: string[];
	try
	{
		entries = await readdir(rootPath);
	}
	catch
	{
		return null;
	}

	const children: FileTreeNode[] = [];

	for (const entry of entries)
	{
		const entryPath = join(rootPath, entry);
		const entryRelative = relativePath ? `${relativePath}/${entry}` : entry;

		try
		{
			const s = await lstat(entryPath);
			if (s.isSymbolicLink()) continue;
			if (s.isDirectory())
			{
				if (EXCLUDED_DIRS.has(entry)) continue;
				const subtree = await scanPluginTree(entryPath, entryRelative);
				if (subtree)
				{
					children.push(subtree);
				}
			}
			else
			{
				children.push(
					{
						path: entryRelative,
					},
				);
			}
		}
		catch
		{
			// skip unreadable entries
		}
	}

	// Sort: directories first, then files, alphabetically within each group
	children.sort((a, b) =>
	{
		const aDir = a.children !== undefined;
		const bDir = b.children !== undefined;
		if (aDir !== bDir) return aDir ? -1 : 1;
		return a.path.localeCompare(b.path);
	});

	return {
		path: relativePath,
		children,
	};
}
