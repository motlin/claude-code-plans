// @vitest-environment jsdom

import {readFileSync} from "node:fs";

import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import
{
	INTERFACE_FONT_FAMILIES,
	interfaceFontHtmlAttrs,
	InterfaceFontSchema,
	SYSTEM_FONT_STACK,
	TRANSCRIPT_TEXT_SIZES,
	TranscriptTextSizeSchema,
} from "../src/lib/appearance";
import {SettingsProvider} from "../src/components/settings-provider";
import {DEFAULTS} from "../src/components/settings-context";
import {FizzyLakeContext, type FizzyLakePart} from "../src/lib/fizzy-lake";
import {TRANSCRIPT_WIDTH_PX} from "../src/lib/transcript-width";
import {ClaudeCodeSettings, GeneralSettings, TranscriptSettings} from "../src/components/settings/settings-sections";
import {ThemeProvider} from "../src/components/theme-provider";
import {installLocalStorage} from "./fake-storage";

const HTML_VARS = [
	"--font-sans",
	"--max-content-width",
	"--transcript-text-size",
	"--transcript-leading",
	"--transcript-comfortable-text-size",
	"--transcript-comfortable-leading",
	"--prompt-text-size",
	"--prompt-line-height",
	"--prompt-comfortable-text-size",
	"--prompt-comfortable-line-height",
] as const;

function htmlVars(): Record<(typeof HTML_VARS)[number], string>
{
	const style = document.documentElement.style;
	return Object.fromEntries(HTML_VARS.map((name) => [name, style.getPropertyValue(name)])) as Record<
		(typeof HTML_VARS)[number],
		string
	>;
}

async function renderTab(tab: React.ReactNode)
{
	render(
		<QueryClientProvider client={new QueryClient()}>
			<ThemeProvider>
				<SettingsProvider>{tab}</SettingsProvider>
			</ThemeProvider>
		</QueryClientProvider>,
	);
	await act(async () => {});
}

function pick(group: string, option: string)
{
	fireEvent.click(
		within(
			screen.getByRole(
				"radiogroup",
				{
					name: group,
				},
			),
		).getByRole(
			"radio",
			{
				name: option,
			},
		),
	);
}

/** The fizzy-lake rollout without its `type` part. */
const PRE_TYPE_PARTS: readonly FizzyLakePart[] = ["color", "panels"];

/** Picks an option from a settings ThemedCombobox (the fizzy `type` Interface font control). */
function choose(name: string, option: string)
{
	fireEvent.click(
		screen.getByRole(
			"combobox",
			{
				name,
			},
		),
	);
	fireEvent.click(
		screen.getByRole(
			"option",
			{
				name: option,
			},
		),
	);
}

function checked(group: string): string | null
{
	return (
		within(
			screen.getByRole(
				"radiogroup",
				{
					name: group,
				},
			),
		)
			.getAllByRole("radio")
			.find((radio) => radio.getAttribute("aria-checked") === "true")?.textContent ?? null
	);
}

beforeEach(() =>
{
	installLocalStorage();
	// The Sessions rows load /api/claude-code-settings; keep them loading and off the network.
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Promise<Response>(() => {})),
	);
	vi.stubGlobal(
		"matchMedia",
		vi.fn(() => (
		{
			matches: false,
			addEventListener: () =>
			{
			},
			removeEventListener: () =>
			{
			},
		})),
	);
});

afterEach(() =>
{
	cleanup();
	vi.unstubAllGlobals();
	for (const name of HTML_VARS) document.documentElement.style.removeProperty(name);
});

describe("appearance setting schemas", () =>
{
	it("maps each interface font to upstream's <html> font attributes", () =>
	{
		expect(
			Object.fromEntries(InterfaceFontSchema.options.map((font) => [font, interfaceFontHtmlAttrs(font)])),
		).toStrictEqual(
			{
				sans:
				{
					"data-font": null,
					"data-system-font": null,
					"data-dyslexic-font": null,
					"data-atkinson-font": null,
				},
				system:
				{
					"data-font": "system",
					"data-system-font": "",
					"data-dyslexic-font": null,
					"data-atkinson-font": null,
				},
				dyslexic:
				{
					"data-font": "system",
					"data-system-font": null,
					"data-dyslexic-font": "",
					"data-atkinson-font": null,
				},
			},
		);
	});

	it("accepts only the upstream interface fonts and transcript text sizes", () =>
	{
		expect(
			{
				fonts: ["sans", "system", "dyslexic", "opendyslexic", ""].map(
					(value) => InterfaceFontSchema.safeParse(value).success,
				),
				sizes: ["sm", "md", "lg", "xl", "medium"].map(
					(value) => TranscriptTextSizeSchema.safeParse(value).success,
				),
				textSizes: TRANSCRIPT_TEXT_SIZES,
				defaults:
				{
					interfaceFont: DEFAULTS.interfaceFont,
					transcriptTextSize: DEFAULTS.transcriptTextSize,
					transcriptWidth: DEFAULTS.transcriptWidth,
					verbosity: DEFAULTS.verbosity,
				},
			},
		).toStrictEqual(
			{
				fonts: [true, true, true, false, false],
				sizes: [true, true, true, false, false],
				textSizes:
				{
					sm:
					{
						fontSize: "0.8125rem",
						lineHeight: "1.42857",
						comfortableFontSize: "0.9375rem",
						comfortableLineHeight: "1.375rem",
						promptFontSize: "13px",
						promptLineHeight: "18px",
					},
					md:
					{
						fontSize: "0.875rem",
						lineHeight: "1.42857",
						comfortableFontSize: "1rem",
						comfortableLineHeight: "1.5rem",
						promptFontSize: "14px",
						promptLineHeight: "20px",
					},
					lg:
					{
						fontSize: "0.9375rem",
						lineHeight: "1.46667",
						comfortableFontSize: "1.125rem",
						comfortableLineHeight: "1.6875rem",
						promptFontSize: "15px",
						promptLineHeight: "21px",
					},
				},
				defaults:
				{
					interfaceFont: "sans",
					transcriptTextSize: "md",
					transcriptWidth: "narrow",
					verbosity: "normal",
				},
			},
		);
	});
});

describe("Appearance settings", () =>
{
	// Upstream fizzy `type`: --fizzy-lake-column:768, [data-transcript-width=m] 960px, =l 1280px.
	it("measures the transcript column at upstream's 768 / 960 / 1280px", () =>
	{
		expect(TRANSCRIPT_WIDTH_PX).toStrictEqual(
			{
				narrow: 768,
				medium: 960,
				wide: 1280,
			},
		);
	});

	it("applies interface font, transcript text size and width as CSS variables on <html>", async () =>
	{
		await renderTab(<GeneralSettings />);
		const initial = htmlVars();

		choose("Interface font", "System");
		choose("Transcript text size", "Large");
		choose("Transcript width", "Wide");
		const changed = htmlVars();
		const stored =
		{
			font: localStorage.getItem("ccp-interface-font"),
			size: localStorage.getItem("ccp-transcript-text-size"),
			width: localStorage.getItem("ccp-transcript-width"),
		};

		choose("Interface font", "Default · Sans");
		choose("Transcript text size", "Small");

		expect(
			{
				initial,
				changed,
				stored,
				reverted: htmlVars(),
			},
		).toStrictEqual(
			{
				initial:
				{
					"--font-sans": "",
					"--max-content-width": "768px",
					"--transcript-text-size": "0.875rem",
					"--transcript-leading": "1.42857",
					"--transcript-comfortable-text-size": "0.9375rem",
					"--transcript-comfortable-leading": "1.3125rem",
					"--prompt-text-size": "14px",
					"--prompt-line-height": "20px",
					"--prompt-comfortable-text-size": "0.9375rem",
					"--prompt-comfortable-line-height": "1.3125rem",
				},
				changed:
				{
					"--font-sans": SYSTEM_FONT_STACK,
					"--max-content-width": "1280px",
					"--transcript-text-size": "0.9375rem",
					"--transcript-leading": "1.46667",
					"--transcript-comfortable-text-size": "1rem",
					"--transcript-comfortable-leading": "1.375rem",
					"--prompt-text-size": "15px",
					"--prompt-line-height": "21px",
					"--prompt-comfortable-text-size": "1rem",
					"--prompt-comfortable-line-height": "1.375rem",
				},
				stored:
				{
					font: "system",
					size: "lg",
					width: "wide",
				},
				reverted:
				{
					"--font-sans": "",
					"--max-content-width": "1280px",
					"--transcript-text-size": "0.8125rem",
					"--transcript-leading": "1.42857",
					"--transcript-comfortable-text-size": "0.875rem",
					"--transcript-comfortable-leading": "1.25rem",
					"--prompt-text-size": "13px",
					"--prompt-line-height": "18px",
					"--prompt-comfortable-text-size": "0.875rem",
					"--prompt-comfortable-line-height": "1.25rem",
				},
			},
		);
	});

	// Upstream's fizzy `type` General row: a ghost Combobox reading "Default · {font}" whose options are each
	// set in their own family (upstream dn: [default, anthropic, system, dyslexic]); local's default is Sans.
	it("offers the interface fonts in a ghost combobox, each option in its own family", async () =>
	{
		await renderTab(<GeneralSettings />);
		const trigger = screen.getByRole(
			"combobox",
			{
				name: "Interface font",
			},
		);
		const root = trigger.closest("[data-cds=Combobox]");
		const initial = trigger.textContent;
		fireEvent.click(trigger);
		const options = screen.getAllByRole("option").map((option) => (
		{
			label: option.textContent,
			// jsdom serializes a family name without its quotes, so compare the names alone.
			fontFamily: option.querySelector<HTMLElement>("span")?.style.fontFamily.replaceAll('"', ""),
			selected: option.getAttribute("aria-selected"),
		}));
		const filter = screen.queryByRole("searchbox");
		fireEvent.click(
			screen.getByRole(
				"option",
				{
					name: "OpenDyslexic",
				},
			),
		);

		expect(
			{
				initial,
				ghost: ["group/cbx", "bg-transparent", "hover:bg-fill-ghost-hover"].filter((name) =>
					root?.classList.contains(name),
				),
				filter,
				options,
				after: screen.getByRole(
					"combobox",
					{
						name: "Interface font",
					},
				).textContent,
				stored: localStorage.getItem("ccp-interface-font"),
			},
		).toStrictEqual(
			{
				initial: "Default · Sans",
				ghost: ["group/cbx", "bg-transparent", "hover:bg-fill-ghost-hover"],
				filter: null,
				options: [
					{
						label: "Default · Sans",
						fontFamily: INTERFACE_FONT_FAMILIES.sans.replaceAll('"', ""),
						selected: "true",
					},
					{
						label: "Sans",
						fontFamily: INTERFACE_FONT_FAMILIES.sans.replaceAll('"', ""),
						selected: "false",
					},
					{
						label: "System",
						fontFamily: INTERFACE_FONT_FAMILIES.system.replaceAll('"', ""),
						selected: "false",
					},
					{
						label: "OpenDyslexic",
						fontFamily: INTERFACE_FONT_FAMILIES.dyslexic.replaceAll('"', ""),
						selected: "false",
					},
				],
				after: "OpenDyslexic",
				stored: "dyslexic",
			},
		);
	});

	it("keeps the pre-rollout segmented Interface font control when fizzy-lake type is off", async () =>
	{
		await renderTab(
			<FizzyLakeContext.Provider value={PRE_TYPE_PARTS}>
				<GeneralSettings />
			</FizzyLakeContext.Provider>,
		);

		expect(
			{
				combobox: screen.queryByRole(
					"combobox",
					{
						name: "Interface font",
					},
				),
				radios: within(
					screen.getByRole(
						"radiogroup",
						{
							name: "Interface font",
						},
					),
				)
					.getAllByRole("radio")
					.map((radio) => radio.textContent),
			},
		).toStrictEqual(
			{
				combobox: null,
				radios: ["Sans", "System", "OpenDyslexic"],
			},
		);
	});

	// Upstream c0db37792 `ln` passes `controlGivesWay` with the `Ht` ghost Combobox (`min-w-0 shrink`, wide popup);
	// segmented rows only get the flag in non-en locales, and no other local row's upstream twin passes it.
	it("lets the type-led Interface font control give way, and no other General or Claude Code row", async () =>
	{
		const columns = (row: Element) => (
		{
			text: row.querySelector("[data-settings-text]")?.className,
			title: row.querySelector('[id$="-title"]')?.className,
			control: row.querySelector("[data-settings-control]")?.className,
		});
		await renderTab(<GeneralSettings />);
		const row = screen.getByRole(
			"group",
			{
				name: "Interface font",
			},
		);
		const root = row.querySelector("[data-cds=Combobox]");
		fireEvent.click(
			within(row).getByRole(
				"combobox",
				{
					name: "Interface font",
				},
			),
		);
		const popupClasses = screen.getByRole("listbox").closest(".absolute")?.className.split(" ") ?? [];
		const typeLed =
		{
			...columns(row),
			comboboxShrinks:
				(root?.classList.contains("min-w-0") ?? false) && (root?.classList.contains("shrink") ?? false),
			comboboxShrink0: root?.classList.contains("shrink-0") ?? false,
			popupWide: ["w-max", "max-w-[min(32rem,calc(100vw-2rem))]", "min-w-56"].every((name) =>
				popupClasses.includes(name),
			),
			popupW56: popupClasses.includes("w-56"),
		};
		const othersGiveWay = () =>
			[...document.querySelectorAll("[data-settings-row]")]
				.filter(
					(other) =>
						!["interface-font", "response-font"].includes(other.getAttribute("data-settings-row") ?? ""),
				)
				.filter((other) =>
				{
					const control = other.querySelector("[data-settings-control]");
					return (
						other.querySelector("[data-settings-text]")?.classList.contains("min-w-min") === true ||
						(control !== null && !control.classList.contains("shrink-0"))
					);
				})
				.map((other) => other.getAttribute("data-settings-row"));
		const generalOthers = othersGiveWay();
		cleanup();
		await renderTab(<ClaudeCodeSettings />);
		const claudeCodeOthers = othersGiveWay();
		cleanup();
		await renderTab(
			<FizzyLakeContext.Provider value={PRE_TYPE_PARTS}>
				<GeneralSettings />
			</FizzyLakeContext.Provider>,
		);
		const segmented = columns(
			screen.getByRole(
				"group",
				{
					name: "Interface font",
				},
			),
		);

		expect(
			{
				typeLed,
				generalOthers,
				claudeCodeOthers,
				segmented,
			},
		).toStrictEqual(
			{
				typeLed:
				{
					text: "flex min-w-min flex-1 flex-col justify-center gap-1 relative",
					title: "text-body text-primary [&:is(:lang(zh),:lang(ja),:lang(ko))]:min-w-15",
					control: "flex min-w-0 items-center",
					comboboxShrinks: true,
					comboboxShrink0: false,
					popupWide: true,
					popupW56: false,
				},
				generalOthers: [],
				claudeCodeOthers: [],
				segmented:
				{
					text: "flex min-w-0 flex-1 flex-col justify-center gap-1",
					title: "text-body text-primary",
					control: "flex shrink-0 items-center",
				},
			},
		);
	});

	// Upstream fizzy `type` (c0db37792 on() picks en/tn/an): ghost Comboboxes reading the plain option label,
	// text size with no description, width and motion with `descriptionHidden` (div[data-settings-desc].sr-only).
	it("renders Transcript text size, width and Motion as ghost comboboxes with hidden descriptions", async () =>
	{
		await renderTab(<GeneralSettings />);
		const rows = ["Transcript text size", "Transcript width", "Motion"].map((name) =>
		{
			const row = screen.getByRole(
				"group",
				{
					name,
				},
			);
			const desc = row.querySelector("[data-settings-desc]");
			return {
				name,
				radiogroup: row.querySelector("[role=radiogroup]") !== null,
				ghost: row.querySelector("[data-cds=Combobox]")?.classList.contains("group/cbx") ?? false,
				trigger: within(row).getByRole(
					"combobox",
					{
						name,
					},
				).textContent,
				desc:
					desc === null
						? null
						:
							{
								className: desc.className,
								text: desc.textContent,
							},
				describedBy: row.getAttribute("aria-describedby") === desc?.id,
			};
		});

		choose("Transcript text size", "Large");
		choose("Transcript width", "Wide");
		choose("Motion", "Reduced");

		expect(
			{
				rows,
				stored:
				{
					size: localStorage.getItem("ccp-transcript-text-size"),
					width: localStorage.getItem("ccp-transcript-width"),
					motion: localStorage.getItem("ccp-motion"),
				},
				after: ["Transcript text size", "Transcript width", "Motion"].map(
					(name) =>
						screen.getByRole(
							"combobox",
							{
								name,
							},
						).textContent,
				),
			},
		).toStrictEqual(
			{
				rows: [
					{
						name: "Transcript text size",
						radiogroup: false,
						ghost: true,
						trigger: "Medium",
						desc: null,
						describedBy: false,
					},
					{
						name: "Transcript width",
						radiogroup: false,
						ghost: true,
						trigger: "Narrow",
						desc:
						{
							className: "sr-only",
							text: "How wide the conversation and message box can get.",
						},
						describedBy: true,
					},
					{
						name: "Motion",
						radiogroup: false,
						ghost: true,
						trigger: "System",
						desc:
						{
							className: "sr-only",
							text: "Reduce animation in streaming responses and other interface elements.",
						},
						describedBy: true,
					},
				],
				stored:
				{
					size: "lg",
					width: "wide",
					motion: "reduced",
				},
				after: ["Large", "Wide", "Reduced"],
			},
		);
	});

	it("keeps the segmented Transcript text size, width and Motion rows with visible descriptions when type is off", async () =>
	{
		await renderTab(
			<FizzyLakeContext.Provider value={PRE_TYPE_PARTS}>
				<GeneralSettings />
			</FizzyLakeContext.Provider>,
		);

		expect(
			["Transcript text size", "Transcript width", "Motion"].map((name) =>
			{
				const row = screen.getByRole(
					"group",
					{
						name,
					},
				);
				const desc = row.querySelector("[data-settings-desc]");
				return {
					combobox: row.querySelector("[role=combobox]") !== null,
					radios: within(
						within(row).getByRole(
							"radiogroup",
							{
								name,
							},
						),
					)
						.getAllByRole("radio")
						.map((radio) => radio.textContent),
					desc:
						desc === null
							? null
							:
								{
									className: desc.className,
									text: desc.textContent,
								},
				};
			}),
		).toStrictEqual([
			{
				combobox: false,
				radios: ["Small", "Medium", "Large"],
				desc:
				{
					className: "text-body text-[var(--settings-muted)]",
					text: "Size of the conversation transcript text.",
				},
			},
			{
				combobox: false,
				radios: ["Narrow", "Medium", "Wide"],
				desc:
				{
					className: "text-body text-[var(--settings-muted)]",
					text: "How wide the conversation and message box can get.",
				},
			},
			{
				combobox: false,
				radios: ["System", "Reduced"],
				desc:
				{
					className: "text-body text-[var(--settings-muted)]",
					text: "Reduce animation in streaming responses and other interface elements.",
				},
			},
		]);
	});

	it("moves Interface font out of Claude Code, whose Appearance keeps only Default transcript view", async () =>
	{
		await renderTab(<ClaudeCodeSettings />);
		const appearance = document.getElementById("appearance");

		expect(
			[...(appearance?.querySelectorAll("[data-settings-row]") ?? [])].map((row) =>
				row.getAttribute("data-settings-row"),
			),
		).toStrictEqual(["default-transcript-view"]);
	});

	it("offers OpenDyslexic, which marks <html>, swaps the Code font placeholder and hides a plain description under type", async () =>
	{
		await renderTab(
			<>
				<GeneralSettings />
				<ClaudeCodeSettings />
			</>,
		);
		const placeholderBefore = screen
			.getByRole(
				"textbox",
				{
					name: "Code font family",
				},
			)
			.getAttribute("placeholder");

		choose("Interface font", "OpenDyslexic");
		const dyslexic =
		{
			dyslexicFont: document.documentElement.getAttribute("data-dyslexic-font"),
			fontSans: document.documentElement.style.getPropertyValue("--font-sans"),
			stored: localStorage.getItem("ccp-interface-font"),
			placeholder: screen
				.getByRole(
					"textbox",
					{
						name: "Code font family",
					},
				)
				.getAttribute("placeholder"),
		};
		choose("Interface font", "Default · Sans");

		const row = screen.getByRole(
			"group",
			{
				name: "Interface font",
			},
		);
		const desc = row.querySelector("[data-settings-desc]");
		expect(
			{
				placeholderBefore,
				dyslexic,
				reverted: document.documentElement.getAttribute("data-dyslexic-font"),
				link: screen.queryByRole(
					"link",
					{
						name: /Font licenses/,
					},
				),
				desc:
					desc === null
						? null
						:
							{
								className: desc.className,
								text: desc.textContent,
							},
				describedBy: row.getAttribute("aria-describedby") === desc?.id,
			},
		).toStrictEqual(
			{
				placeholderBefore: "e.g. JetBrains Mono",
				dyslexic:
				{
					dyslexicFont: "",
					fontSans: "",
					stored: "dyslexic",
					placeholder: "e.g. OpenDyslexic Mono",
				},
				reverted: null,
				link: null,
				desc:
				{
					className: "sr-only",
					text: "Font for the whole interface — menus, sidebars, and panels.",
				},
				describedBy: true,
			},
		);
	});

	it("keeps the visible description and Font licenses link when fizzy-lake type is off", async () =>
	{
		await renderTab(
			<FizzyLakeContext.Provider value={PRE_TYPE_PARTS}>
				<GeneralSettings />
			</FizzyLakeContext.Provider>,
		);

		const link = screen.getByRole(
			"link",
			{
				name: "Font licenses",
				description: "(opens in new tab)",
			},
		);
		const desc = screen
			.getByRole(
				"group",
				{
					name: "Interface font",
				},
			)
			.querySelector("[data-settings-desc]");
		const span = link.querySelector(".sr-only[hidden]");
		expect(
			{
				link:
				{
					href: link.getAttribute("href"),
					target: link.getAttribute("target"),
					rel: link.getAttribute("rel"),
					text: link.textContent,
					srOnly: span?.textContent ?? null,
					describedBy: span !== null && link.getAttribute("aria-describedby") === span.id,
				},
				desc:
					desc === null
						? null
						:
							{
								className: desc.className,
								text: desc.textContent,
							},
			},
		).toStrictEqual(
			{
				link:
				{
					href: "/third-party-notices.txt",
					target: "_blank",
					rel: "noopener",
					text: "Font licenses(opens in new tab)",
					srOnly: "(opens in new tab)",
					describedBy: true,
				},
				desc:
				{
					className: "text-body text-[var(--settings-muted)]",
					text: "Font for the whole interface — menus, sidebars, and panels. Font licenses(opens in new tab)",
				},
			},
		);
	});

	it("maps html[data-dyslexic-font] to the self-hosted OpenDyslexic face", () =>
	{
		const css = readFileSync("src/styles/globals.css", "utf8");
		const rule = /html\[data-dyslexic-font\]\s*\{([^}]*)\}/.exec(css)?.[1]?.trim() ?? null;
		expect(
			{
				imports: css.includes('@import "@fontsource/opendyslexic/400.css";'),
				rule,
				notices: readFileSync("public/third-party-notices.txt", "utf8").includes("OpenDyslexic"),
			},
		).toStrictEqual(
			{
				imports: true,
				rule: '--font-sans: "OpenDyslexic", system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;',
				notices: true,
			},
		);
	});

	it("reads stored appearance values and ignores unknown ones", async () =>
	{
		localStorage.setItem("ccp-interface-font", "system");
		localStorage.setItem("ccp-transcript-text-size", "huge");
		await renderTab(
			<>
				<GeneralSettings />
				<ClaudeCodeSettings />
			</>,
		);

		expect(
			{
				font: screen.getByRole(
					"combobox",
					{
						name: "Interface font",
					},
				).textContent,
				size: screen.getByRole(
					"combobox",
					{
						name: "Transcript text size",
					},
				).textContent,
				width: screen.getByRole(
					"combobox",
					{
						name: "Transcript width",
					},
				).textContent,
				view: checked("Default transcript view"),
				fontSans: document.documentElement.style.getPropertyValue("--font-sans"),
			},
		).toStrictEqual(
			{
				font: "System",
				size: "Medium",
				width: "Narrow",
				view: "Normal",
				fontSans: SYSTEM_FONT_STACK,
			},
		);
	});

	it("writes the default transcript view to verbosity, or to its own flag for Focus, with the upstream description", async () =>
	{
		await renderTab(<ClaudeCodeSettings />);
		const pickDefault = (label: string) =>
		{
			pick("Default transcript view", label);
			return {
				focus: localStorage.getItem("ccp-default-view-is-focus"),
				verbosity: localStorage.getItem("ccp-verbosity"),
				thinking: localStorage.getItem("ccp-show-thinking"),
				checked: checked("Default transcript view"),
			};
		};

		const row = screen.getByRole(
			"group",
			{
				name: "Default transcript view",
			},
		);
		expect(
			{
				picks: ["Thinking", "Focus", "Verbose"].map(pickDefault),
				description: row.getAttribute("aria-describedby") === null ? null : row.textContent,
			},
		).toStrictEqual(
			{
				picks: [
					{
						focus: "false",
						verbosity: "thinking",
						thinking: "true",
						checked: "Thinking",
					},
					{
						focus: "true",
						verbosity: "thinking",
						thinking: "true",
						checked: "Focus",
					},
					{
						focus: "false",
						verbosity: "verbose",
						thinking: "true",
						checked: "Verbose",
					},
				],
				description: "Default transcript viewHow much detail new sessions show.NormalFocusThinkingVerbose",
			},
		);
	});

	// Upstream gates the dot and Reset on __gb__4076713163, which is off for this account.
	it("draws no dot or Reset on rows changed from their default", async () =>
	{
		await renderTab(
			<FizzyLakeContext.Provider value={PRE_TYPE_PARTS}>
				<GeneralSettings />
				<ClaudeCodeSettings />
			</FizzyLakeContext.Provider>,
		);
		const chrome = (name: string) =>
		{
			const row = screen.getByRole(
				"group",
				{
					name,
				},
			);
			return {
				dot: row.querySelector("[data-testid=setting-modified-dot]")?.getAttribute("aria-label") ?? null,
				reset:
					within(row)
						.queryByRole(
							"button",
							{
								name: /^Reset .* to default$/,
							},
						)
						?.getAttribute("aria-label") ?? null,
			};
		};
		const rows = ["Transcript text size", "Transcript width", "Default transcript view"];

		pick("Transcript text size", "Large");
		pick("Transcript width", "Wide");
		pick("Default transcript view", "Verbose");

		expect(
			{
				chrome: rows.map(chrome),
				checked: rows.map(checked),
			},
		).toStrictEqual(
			{
				chrome: rows.map(() => (
				{
					dot: null,
					reset: null,
				})),
				checked: ["Large", "Wide", "Verbose"],
			},
		);
	});
});

describe("Transcript settings ▸ Custom state", () =>
{
	it("notes when the toggles no longer match a default transcript view preset", async () =>
	{
		await renderTab(<TranscriptSettings />);
		const before = screen.queryByText(/Custom/);

		fireEvent.click(
			screen.getByRole(
				"switch",
				{
					name: "Debug",
				},
			),
		);
		const unaffected = screen.queryByText(/Custom/);
		fireEvent.click(
			screen.getByRole(
				"switch",
				{
					name: "Passed hooks",
				},
			),
		);

		expect(
			{
				before,
				unaffected,
				after: screen.getByRole("status").textContent,
			},
		).toStrictEqual(
			{
				before: null,
				unaffected: null,
				after: "Custom: these toggles differ from the Normal default transcript view (Code ▸ Appearance).",
			},
		);
	});
});
