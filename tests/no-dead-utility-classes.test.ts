import {globSync, readFileSync} from "node:fs";

import {Scanner} from "@tailwindcss/oxide";
import {parseSync, Visitor} from "oxc-parser";
import {describe, expect, it} from "vite-plus/test";

import {loadDesignSystem} from "./helpers/tailwind-design-system";

const stripComments = (code: string) =>
	code.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

const SENTINEL = "\u0000";

let sources: [path: string, code: string][] | undefined;

/** Every non-test src file with its text, read once per run and shared by the checks. */
function sourceFiles(): [path: string, code: string][]
{
	sources ??= globSync("src/**/*.{ts,tsx}")
		.filter((file) => !file.includes(".test."))
		.map((path) => [path, readFileSync(path, "utf8")]);
	return sources;
}

/** Static class tokens from className literals and `*_CLASS` constants, each with the file:line it came from. */
function collectTokens(): Map<string, string[]>
{
	const tokens = new Map<string, string[]>();
	const literal = String.raw`"([^"]*)"|'([^']*)'|\x60([^\x60]*)\x60`;
	const patterns = [
		new RegExp(String.raw`className=(?:"([^"]*)"|\{"([^"]*)"\}|\{'([^']*)'\}|\{\x60([^\x60]*)\x60\})`, "g"),
		new RegExp(String.raw`(?:const|let) [A-Z][A-Z0-9_]*_CLASS(?:ES|NAME)?(?:: [^=]+)? =\s*(?:${literal})`, "g"),
	];
	for (const [path, text] of sourceFiles())
	{
		const code = stripComments(text);
		for (const pattern of patterns)
		{
			for (const match of code.matchAll(pattern))
			{
				const body = (match.slice(1) as (string | undefined)[]).find((group) => group !== undefined) ?? "";
				const line = code.slice(0, match.index).split("\n").length;
				const words = body.replaceAll(/\$\{[^}]*\}/g, SENTINEL).split(/\s+/);
				for (const word of words)
				{
					if (word === "" || word.includes(SENTINEL)) continue;
					const sites = tokens.get(word) ?? [];
					if (!sites.includes(`${path}:${line}`)) sites.push(`${path}:${line}`);
					tokens.set(word, sites);
				}
			}
		}
	}
	return tokens;
}

/** Class names that some stylesheet styles by selector, so they are real hooks rather than dead utilities. */
function stylesheetClasses(): Set<string>
{
	const sheets = [
		"src/styles/globals.css",
		"src/styles/file-type-icons.css",
		"src/components/markdown-article.module.css",
	];
	return new Set(
		sheets.flatMap((path) =>
			[...stripComments(readFileSync(path, "utf8")).matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)].map(
				([, name]) => name ?? "",
			),
		),
	);
}

/** Names that mark a class context: `className` props, `*Class`/`*_CLASS` bindings and keys, and class-joining calls. */
const CLASS_NAME = /class/i;
const CLASS_CALLS = new Set(["clsx", "cn", "cx", "twMerge"]);

type DesignSystem = Awaited<ReturnType<typeof loadDesignSystem>>;

const nameOf = (node: unknown) =>
{
	const name = (
		node as
		{
			name?: unknown;
		} | null
	)?.name;
	return typeof name === "string" ? name : "";
};

/**
 * Template literal pieces glued to an interpolation that only form a class with it, so Tailwind's scanner, which reads
 * source text, never compiles the class. Anywhere in src: a variant chain beside an interpolation (`stacks:${OPEN}`,
 * `${PRE_FIZZY}:shadow-x`), judged by whether the static side compiles. In a class context (`className` props,
 * `*Class`/`*_CLASS` bindings and keys, class-joining calls) also a class family completed from one (`bg-${tone}`,
 * `w-[${n}px]`). Plain stylesheet classes (`.epitaxy-agent-cell--done`) are exempt: globals.css spells them out.
 *
 * Only files whose text holds `${` can glue anything, so the rest are never parsed; the JS-shaped AST skips type
 * annotations, which hold no template literal expressions; and oxc's Visitor tracks the class context with enter/exit
 * counters instead of walking every property of every node.
 */
function gluedClassFragments(designSystem: DesignSystem, styled: Set<string>): string[]
{
	const compiles = (candidate: string) => designSystem.candidatesToCss([candidate])[0] !== null;
	const found: string[] = [];
	let path = "";
	let code = "";
	// Ancestors that make a class context, and non-class JSX props (`key`, `id`, `aria-*`), whose
	// `key={\`file:${path}\`}` reads like a variant but holds no classes, so their subtrees are skipped.
	let classDepth = 0;
	let skipDepth = 0;
	const classContext = <T>(isClass: (node: T) => boolean) =>
	{
		const step = (delta: number) => (node: T) =>
		{
			if (isClass(node)) classDepth += delta;
		};
		return [step(1), step(-1)] as const;
	};
	const [enterDeclarator, exitDeclarator] = classContext((node: {id: unknown}) => CLASS_NAME.test(nameOf(node.id)));
	const [enterProperty, exitProperty] = classContext((node: {key: unknown}) => CLASS_NAME.test(nameOf(node.key)));
	const [enterFunction, exitFunction] = classContext((node: {id: unknown}) => CLASS_NAME.test(nameOf(node.id)));
	const [enterCall, exitCall] = classContext((node: {callee: unknown}) => CLASS_CALLS.has(nameOf(node.callee)));
	const jsxAttribute = (delta: number) => (node: {name: unknown}) =>
	{
		if (CLASS_NAME.test(nameOf(node.name))) classDepth += delta;
		else skipDepth += delta;
	};
	const visitor = new Visitor(
		{
			VariableDeclarator: enterDeclarator,
			"VariableDeclarator:exit": exitDeclarator,
			Property: enterProperty,
			"Property:exit": exitProperty,
			FunctionDeclaration: enterFunction,
			"FunctionDeclaration:exit": exitFunction,
			CallExpression: enterCall,
			"CallExpression:exit": exitCall,
			JSXAttribute: jsxAttribute(1),
			"JSXAttribute:exit": jsxAttribute(-1),
			TemplateLiteral(node)
			{
				if (skipDepth > 0) return;
				const context = classDepth > 0;
				const {quasis} = node;
				quasis.forEach((quasi, index) =>
				{
					const before = index === quasis.length - 1 ? "" : (/\S*$/.exec(quasi.value.raw)?.[0] ?? "");
					const after = index === 0 ? "" : (/^\S*/.exec(quasi.value.raw)?.[0] ?? "");
					const glued = [
						before.endsWith(":") && compiles(`${before}flex`) ? before : "",
						after.startsWith(":") && compiles(after.slice(1)) ? after : "",
						context && /[-[/_!]$/.test(before) && !styled.has(before) ? before : "",
						context && /^[-\]/[]/.test(after) ? after : "",
					];
					for (const fragment of new Set(glued.filter((piece) => piece !== "")))
					{
						const line = code.slice(0, node.start).split("\n").length;
						found.push(`${path}:${line} ${fragment}`);
					}
				});
			},
		},
	);
	for ([path, code] of sourceFiles())
	{
		if (!code.includes("${")) continue;
		visitor.visit(
			parseSync(
				path,
				code,
				{
					astType: "js",
				},
			).program,
		);
	}
	return found;
}

/** Every string an import exports, including those inside exported objects and arrays. */
function exportedStrings(value: unknown, seen = new Set<unknown>()): string[]
{
	if (typeof value === "string") return [value];
	if (value === null || typeof value !== "object" || seen.has(value)) return [];
	seen.add(value);
	if (Array.isArray(value)) return value.flatMap((item) => exportedStrings(item, seen));
	if (Object.getPrototypeOf(value) !== Object.prototype) return [];
	return Object.values(value).flatMap((item) => exportedStrings(item, seen));
}

/**
 * Every `--name` that code gives a value: a declaration, an object key, an arbitrary property, a `setProperty` call, or
 * a constant holding the name for one.
 */
function definedVariables(code: string): string[]
{
	return [
		...code.matchAll(/(?<![\w-])(--[\w-]+)["'\x60]?(?: as string)?\]?\s*:/g),
		...code.matchAll(/(?:setProperty\(|const \w+ =)\s*["'\x60](--[\w-]+)["'\x60]/g),
	].map(([, name]) => name ?? "");
}

const BASE_UI = "Base UI sets it on the popup, positioner or panel at runtime";

/** A read with no fallback: `var(--name)`, or Tailwind's `utility-(--name)` shorthand for it. */
const VARIABLE_READ = /(?:var\(\s*|-\((?:[a-z-]+:)?)(--[\w-]+)\s*\)/g;

/** Custom properties that something outside src and the dependency stylesheets sets, each with its reason. */
const VARIABLE_ALLOWLIST: Record<string, string> =
{
	"--anchor-width": BASE_UI,
	"--available-width": BASE_UI,
	"--collapsible-panel-height": BASE_UI,
	"--transform-origin": BASE_UI,
	"--diffs-dark": "@pierre/diffs writes the dark theme's text color inline on its host",
	"--diffs-light": "@pierre/diffs writes the light theme's text color inline on its host",
	"--shiki-dark": "Shiki writes it inline on each token of a two-theme code block",
	"--tw-border-style": "Tailwind registers it with @property when a border utility compiles",
};

const HOOK = "test or JS hook mirroring upstream's class name";

/** Tokens that compile to nothing on purpose, each with its reason. */
const ALLOWLIST: Record<string, string> =
{
	"draggable-none": "upstream Electron app-region utility; no browser meaning",
	"cc-lined-title-group": HOOK,
	"cds-card-body": HOOK,
	"cds-card-fill": HOOK,
	"cds-file-name": HOOK,
	"cds-file-name-drawn": HOOK,
	"cds-file-name-lifted": HOOK,
	"cds-file-name-text": HOOK,
	"cds-message-foldable":
		"upstream's fold hook; its only rule targets [data-unmeasured], which local never sets (TruncatedContent measures in JS)",
	"cds-root":
		"upstream's cds portal-root marker (`rx`); local cds tokens live on :root, so the wrapper needs no styles",
	"cds-table-lines":
		"upstream's table line marker; its only rule targets [data-cds-above-state-row], which no local table draws",
	"cds-user-message-body": HOOK,
	"current-nav-row": "upstream's current-row marker; no shipped stylesheet rule targets it",
	"customize-type-filter":
		"upstream's unified Plugins Type filter wrapper marker; no shipped stylesheet rule targets it",
	"df-chrome-btn": HOOK,
	"df-compact-trigger": HOOK,
	"df-family-stub": HOOK,
	"df-footer-aux": HOOK,
	"df-footer-name": HOOK,
	"df-footer-row": HOOK,
	"df-footer-suffix-text": HOOK,
	"df-nav-scroll-box": HOOK,
	"df-recents-anchor": HOOK,
	"df-session-list": HOOK,
	"df-sortable-section": HOOK,
	"df-user-menu-btn": HOOK,
	"df-user-menu-caret": HOOK,
	"df-user-menu-words": HOOK,
	"epitaxy-answer-option": HOOK,
	"epitaxy-answer-preview": HOOK,
	"epitaxy-approval-actions": HOOK,
	"epitaxy-approval-card":
		"upstream's approval card class, which the read gates find the card (and its read-lines) by",
	"epitaxy-approval-body":
		"upstream's approval body class, which the session dock column's short-viewport overscroll rule selects on",
	"epitaxy-approval-read-hint": HOOK,
	"epitaxy-chat-panel": "upstream's chat panel class, which the session outline's gutter variants select on",
	"epitaxy-side-chat": HOOK,
	"epitaxy-user-turn": HOOK,
	"epitaxy-code-card": HOOK,
	"epitaxy-diff": HOOK,
	"epitaxy-panel-subheader": HOOK,
	"epitaxy-pill-body": HOOK,
	"epitaxy-pill-body--flat": HOOK,
	"epitaxy-pill-remove": HOOK,
	"epitaxy-rail-lined": HOOK,
	"epitaxy-reply-flash-accent": HOOK,
	"epitaxy-pane-close-control": HOOK,
	"epitaxy-root": HOOK,
	"epitaxy-status-control": HOOK,
	"epitaxy-titlebar-end": "upstream's titlebar trail class; it only carries desktop app-region rules",
	"epitaxy-toc": HOOK,
	"epitaxy-transcript-typography":
		"upstream's transcript typography scope on the sticky prompt bubble's row; its rules reach only descendants the bubble does not have",
	"epitaxy-user-list": "upstream's user prompt list marker class; no shipped stylesheet rule targets it",
	"mdx-editor-wrapper": HOOK,
	"settings-row-title": HOOK,
	spark: HOOK,
	"status-dot":
		"local test hook on the sidebar status Pulse's contents wrapper, read with its data-kind; no rule styles it",
	"tiles-drag-handle": "upstream's Move grip class, which tile focus eligibility skips; no rule styles it",
	"tiles-shell": "upstream's tile shell class on the cell that adopts the tile's content host; no rule styles it",
	"usage-band-enter": HOOK,
};

/** Known-dead tokens waiting on a queued task; each must stay dead, so the entry goes once the fix lands. */
const PENDING: Record<string, string> = {};

describe("no dead utility classes", () =>
{
	it("compiles every static className token and *_CLASS constant, or knows why it doesn't", async () =>
	{
		const designSystem = await loadDesignSystem();
		const tokens = collectTokens();
		const styled = stylesheetClasses();
		const names = [...tokens.keys()];
		const rules = designSystem.candidatesToCss(names);
		const dead: Record<string, string[]> = {};
		const pendingStillDead: Record<string, boolean> = {};
		names.forEach((name, index) =>
		{
			if (rules[index] !== null) return;
			if (/^(group|peer)(\/[\w-]+)?$/.test(name) || styled.has(name) || name in ALLOWLIST) return;
			if (name in PENDING)
			{
				pendingStillDead[name] = true;
				return;
			}
			dead[name] = tokens.get(name) ?? [];
		});

		expect(
			{
				dead,
				pendingStillDead,
				staleAllowlist: Object.keys(ALLOWLIST).filter((name) => !tokens.has(name)),
			},
		).toStrictEqual(
			{
				dead: {},
				pendingStillDead: Object.fromEntries(Object.keys(PENDING).map((name) => [name, true])),
				staleAllowlist: [],
			},
		);
	});

	it("defines every CSS variable that src reads without a fallback, or knows what sets it", () =>
	{
		const sheets = globSync("src/**/*.css").map((path): [string, string] => [path, readFileSync(path, "utf8")]);
		const src = [...sourceFiles(), ...sheets].map(([path, text]): [string, string] => [path, stripComments(text)]);
		const dependencies = [
			"node_modules/tailwindcss/theme.css",
			"node_modules/tw-animate-css/dist/tw-animate.css",
			"node_modules/@pierre/diffs/dist/style.js",
		].map((path) => readFileSync(path, "utf8"));
		const defined = new Set([...src.map(([, code]) => code), ...dependencies].flatMap(definedVariables));
		const undefinedReads: Record<string, string[]> = {};
		for (const [path, code] of src)
		{
			for (const [, name = ""] of code.matchAll(VARIABLE_READ))
			{
				if (defined.has(name)) continue;
				const paths = (undefinedReads[name] ??= []);
				if (!paths.includes(path)) paths.push(path);
			}
		}
		expect(
			{
				undefinedReads: Object.fromEntries(
					Object.entries(undefinedReads).filter(([name]) => !(name in VARIABLE_ALLOWLIST)),
				),
				staleAllowlist: Object.keys(VARIABLE_ALLOWLIST).filter((name) => !(name in undefinedReads)),
			},
		).toStrictEqual(
			{
				undefinedReads: {},
				staleAllowlist: [],
			},
		);
	});

	it("names no density variant in src, comments included", () =>
	{
		const densityUtilities = sourceFiles().flatMap(([path, text]) =>
			[...text.matchAll(/\b(?:comfortable|compact):[^\s"'`]+/g)].map(([utility]) => `${path} ${utility}`),
		);
		expect(densityUtilities).toStrictEqual([]);
	});

	it("spells every class out in full, never gluing a variant or class family onto an interpolation", async () =>
	{
		const styled = new Set([...stylesheetClasses()].map((name) => name.replace(/[^-]*$/, "")));
		expect(gluedClassFragments(await loadDesignSystem(), styled)).toStrictEqual([]);
	});

	it("finds every class the shared class-constant modules export in source text, as Tailwind's scanner does", () =>
	{
		const modules = import.meta.glob<Record<string, unknown>>(
			[
				"../src/components/ui/*.ts",
				"../src/**/*-classes.ts",
				"../src/**/*-class.ts",
				"../src/components/**/*-tokens.ts",
				"../src/lib/palette-tokens.ts",
			],
			{
				eager: true,
			},
		);
		const scanner = new Scanner({});
		const scanned = new Set(
			scanner.scanFiles(
				globSync("src/**/*.{ts,tsx}").map((path) => (
				{
					content: readFileSync(path, "utf8"),
					extension: "tsx",
				})),
			),
		);
		const missing = Object.entries(modules).flatMap(([path, exports]) =>
			exportedStrings(Object.values(exports))
				.flatMap((value) => value.split(/\s+/))
				.filter((name) => name !== "" && !scanned.has(name))
				.filter((name) =>
					scanner
						.scanFiles([
							{
								content: name,
								extension: "html",
							},
						])
						.includes(name),
				)
				.map((name) => `${path} ${name}`),
		);
		expect([...new Set(missing)]).toStrictEqual([]);
	});

	it("loads tw-animate and the custom variants, so the harness itself can tell live from dead", async () =>
	{
		const designSystem = await loadDesignSystem();
		const rules = designSystem.candidatesToCss([
			"animate-in",
			"fade-in-0",
			"group/x",
			"px-3",
			"comfortable:gap-1.5",
			"touch:gap-1.5",
		]);

		expect(rules.map((rule) => (rule === null ? null : typeof rule))).toStrictEqual([
			"string",
			"string",
			null,
			"string",
			null,
			"string",
		]);
	});
});
