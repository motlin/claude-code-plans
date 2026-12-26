// @vitest-environment jsdom

import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeAll, describe, expect, it} from "vite-plus/test";

import {preloadFileTypeIcons} from "../src/components/file-type-icons-loader";
import {linkifyPlain} from "../src/components/linkify-plain";
import {UserInlineText, UserPlainText} from "../src/components/user-plain-text";

afterEach(cleanup);

const FAKE_GH = `ghp_${"A".repeat(36)}`;
const KEY_KIND = ["RSA", "PRIVATE", "KEY"].join(" ");
const PEM = `-----BEGIN ${KEY_KIND}-----\nMIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX6Ppy1tPf9Cnzj4p4WGeKLs1Pt8Qu\n-----END ${KEY_KIND}-----`;
const MASKED_GH = `ghp_AAAA${"•".repeat(32)}`;

describe("user text secret masking and cloaks (upstream c59c32499 XF, live 2026-11-23)", () =>
{
	it("cloaks each token in a user turn behind its own reveal button, in prose and in a code chip", () =>
	{
		const cloaks = (container: HTMLElement) =>
			[...container.querySelectorAll("[data-redacted-secret]")].map((cloak) => (
			{
				inCode: cloak.closest("bdi > code") !== null,
				hidden: cloak.querySelector("[aria-hidden=true]")?.textContent,
				button: cloak.querySelector("button")?.getAttribute("aria-label"),
				pressed: cloak.querySelector("button")?.getAttribute("aria-pressed"),
			}));
		const {container} = render(<UserPlainText text={`use ${FAKE_GH} and \`x ${FAKE_GH}\` please`} />);
		const before = cloaks(container);
		fireEvent.click(container.querySelector("button")!);
		expect(
			{
				before,
				revealed: container.querySelector("[data-redacted-secret]")?.textContent,
				label: container.querySelector("button")?.getAttribute("aria-label"),
			},
		).toStrictEqual(
			{
				before: [
					{
						inCode: false,
						hidden: MASKED_GH,
						button: "Reveal GitHub token",
						pressed: "false",
					},
					{
						inCode: true,
						hidden: MASKED_GH,
						button: "Reveal GitHub token",
						pressed: "false",
					},
				],
				revealed: FAKE_GH,
				label: "Reveal GitHub token",
			},
		);
	});

	it("masks a token in a queued (nonInteractive) user turn with no reveal button", () =>
	{
		const {container} = render(<UserPlainText text={`use ${FAKE_GH} please`} nonInteractive />);
		expect(
			{
				text: container.textContent,
				buttons: container.querySelectorAll("button").length,
			},
		).toStrictEqual(
			{
				text: `use ${MASKED_GH} please`,
				buttons: 0,
			},
		);
	});

	it("masks a token inside a user fence", () =>
	{
		const {container} = render(<UserPlainText text={`see\n\`\`\`\n${FAKE_GH}\n\`\`\``} />);
		expect(container.textContent.includes(FAKE_GH)).toBe(false);
	});

	it("masks inline user text", () =>
	{
		const {container} = render(<UserInlineText text={`a ${FAKE_GH}`} codeSpans={false} />);
		expect(container.textContent).toBe(`a ${MASKED_GH}`);
	});

	it("trims option description and user turn URLs with upstream's ts, as both paint through xr", () =>
	{
		const hrefs = (node: React.ReactElement) =>
		{
			const {container} = render(node);
			const result = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
			cleanup();
			return result;
		};
		expect([
			hrefs(<UserInlineText text="see https://e.com/x... and https://e.com/a[1]" codeSpans={false} />),
			hrefs(<UserPlainText text="see https://e.com/x... and https://e.com/y،." />),
		]).toStrictEqual([
			["https://e.com/x..", "https://e.com/a[1]"],
			["https://e.com/x..", "https://e.com/y"],
		]);
	});

	it("draws a user turn's links as upstream's xr under the transcript policy: TextLinks, markdown labels with the host disclosed, deceptive links confirmed or as words", () =>
	{
		const {container} = render(
			<UserPlainText text="see [docs](https://example.org/d) and https://user:pw@example.com/a and https://xn--e1afmkfd.example/b and https://example.com/c?open_in_browser=1" />,
		);
		expect(
			{
				links: [...container.querySelectorAll("a")].map((a) => [
					a.getAttribute("href"),
					a.getAttribute("rel"),
					a.getAttribute("dir"),
					a.textContent,
				]),
				words: [...container.querySelectorAll("p > span[dir=ltr]")].map((span) => span.textContent),
			},
		).toStrictEqual(
			{
				links: [
					["https://example.org/d", "noreferrer", "ltr", "docs (→ example.org)"],
					[
						"https://xn--e1afmkfd.example/b",
						"noopener noreferrer",
						"ltr",
						"https://xn--e1afmkfd.example/b(opens in new tab)",
					],
					["https://example.com/c", "noreferrer", "ltr", "https://example.com/c?open_in_browser=1"],
				],
				words: ["https://user:pw@example.com/a"],
			},
		);
	});

	it("draws a pending user turn's links as upstream's non-interactive words", () =>
	{
		const {container} = render(<UserPlainText text="see https://example.com/a" nonInteractive />);
		expect(
			{
				links: container.querySelectorAll("a").length,
				words: [...container.querySelectorAll("span[dir=ltr]")].map((span) => [
					span.className,
					span.textContent,
				]),
			},
		).toStrictEqual(
			{
				links: 0,
				words: [
					[
						"text-upstream-accent underline underline-offset-[3px] decoration-[color-mix(in_srgb,currentColor,transparent_60%)]",
						"https://example.com/a",
					],
				],
			},
		);
	});

	it("draws an option description's links under the option card policy: deceptive links as words, never the confirm", () =>
	{
		const {container} = render(
			<UserInlineText
				text="see [b](https://xn--e1afmkfd.example/b) or https://xn--e1afmkfd.example/c or https://example.com/d"
				codeSpans={false}
			/>,
		);
		expect(
			{
				links: [...container.querySelectorAll("a")].map((a) => a.getAttribute("href")),
				words: [...container.querySelectorAll("span[dir=ltr]:not(.opacity-70)")].map(
					(span) => span.textContent,
				),
			},
		).toStrictEqual(
			{
				links: ["https://example.com/d"],
				words: ["b (→ xn--e1afmkfd.example)", "https://xn--e1afmkfd.example/c"],
			},
		);
	});
});

describe("linkifyPlain (upstream c40ad8c1e y with the tool body policy Zx and cap Qx)", () =>
{
	function anchors(text: string, maxLinks = Infinity)
	{
		const {container} = render(
			<div>
				{linkifyPlain(
					text,
					{
						maxLinks,
					},
				)}
			</div>,
		);
		// The external TextLink's hidden "(opens in new tab)" hint is its description, not visible text.
		const visible = container.cloneNode(true) as HTMLElement;
		for (const hint of visible.querySelectorAll("[hidden]")) hint.remove();
		return {
			text: visible.textContent,
			links: [...visible.querySelectorAll("a")].map((a) => (
			{
				href: a.getAttribute("href"),
				text: a.textContent,
				target: a.getAttribute("target"),
				rel: a.getAttribute("rel"),
				dir: a.getAttribute("dir"),
				cds: a.getAttribute("data-cds"),
				className: a.className,
			})),
			words: [...container.querySelectorAll("span[dir=ltr]")].map((span) => span.textContent),
		};
	}

	it("links URLs as external TextLinks (upstream jq), trimming trailing punctuation and an unbalanced paren", () =>
	{
		expect(anchors("see https://e.com/x).")).toStrictEqual(
			{
				text: "see https://e.com/x).",
				links: [
					{
						href: "https://e.com/x",
						text: "https://e.com/x",
						target: "_blank",
						rel: "noopener noreferrer",
						dir: "ltr",
						cds: "TextLink",
						className: "cds-reset text-link inline cursor-pointer",
					},
				],
				words: [],
			},
		);
	});

	it("links the bare status host and trims an unbalanced closing bracket", () =>
	{
		expect([
			anchors("down? status.claude.com").links.map((l) => [l.href, l.text]),
			anchors("[https://e.com/a]").links.map((l) => [l.href, l.text]),
		]).toStrictEqual([
			[["https://status.claude.com", "status.claude.com"]],
			[["https://e.com/a", "https://e.com/a"]],
		]);
	});

	it("trims each URL with upstream's ts on both sides of the bracket trim: one sentence mark, every RTL mark, never a balanced ]", () =>
	{
		expect(
			[
				"see https://e.com/x...",
				"see https://e.com/a[1].",
				"see https://e.com/y،.",
				"see (https://e.com/z))",
			].map((text) => anchors(text).links.map((l) => [l.href, l.text])),
		).toStrictEqual([
			[["https://e.com/x.", "https://e.com/x."]],
			[["https://e.com/a[1]", "https://e.com/a[1]"]],
			[["https://e.com/y", "https://e.com/y"]],
			[["https://e.com/z", "https://e.com/z"]],
		]);
	});

	it("stops linking after maxLinks matches", () =>
	{
		const urls = Array.from(
			{
				length: 201,
			},
			(_, i) => `https://e.com/${i}`,
		);
		const result = anchors(urls.join(" "), 200);
		expect(
			{
				count: result.links.length,
				last: result.links.at(-1)?.href,
				text: result.text,
			},
		).toStrictEqual(
			{
				count: 200,
				last: "https://e.com/199",
				text: urls.join(" "),
			},
		);
	});

	it("draws a URL that carries a secret as plain ltr words, not a link", () =>
	{
		expect(anchors(`https://e.com/?t=${FAKE_GH}`)).toStrictEqual(
			{
				text: `https://e.com/?t=${FAKE_GH}`,
				links: [],
				words: [`https://e.com/?t=${FAKE_GH}`],
			},
		);
	});
});

/** Upstream `R`'s icon class: the glyph centred over the hidden `@`. */
const MENTION_ICON_CLASS = "absolute inset-y-0 start-1/2 my-auto -translate-x-1/2";
/** Upstream `I` (c8a6d9da5) with local token names: the fallback chip, outside a file-refs provider. */
const MENTION_FALLBACK_CLASS =
	"epitaxy-link-chip items-center rounded-sm bg-upstream-accent-muted px-1.5 align-baseline text-primary no-underline inline-block max-w-full leading-tight [baseline-source:first] wrap-anywhere ps-1";

beforeAll(async () =>
{
	await preloadFileTypeIcons();
});

describe("user-text @path mention chips (upstream R in c8a6d9da5)", () =>
{
	function chips(container: HTMLElement)
	{
		return Array.from(container.querySelectorAll(".epitaxy-link-chip"), (chip) =>
		{
			const bdi = chip.querySelector(":scope > bdi[dir=ltr]");
			const slot = bdi?.querySelector(":scope > span.relative.ms-0\\.25.me-1");
			const icon = slot?.firstElementChild;
			return {
				className: chip.getAttribute("class"),
				role: chip.getAttribute("role"),
				text: bdi?.textContent,
				hidden: slot?.querySelector(":scope > span.opacity-0")?.textContent,
				icon: icon?.getAttribute("class")?.includes(MENTION_ICON_CLASS) ?? false,
				iconSize:
					icon === undefined || icon === null
						? null
						: (icon as HTMLElement).style.width || icon.getAttribute("width"),
				folder: icon?.getAttribute("class")?.includes("lucide-folder") ?? false,
			};
		});
	}

	it("draws file and folder mentions of a fileMentions prompt as chips with the glyph over a hidden @", () =>
	{
		const {container} = render(
			<UserPlainText
				text={'fix @src/a.ts now, then @docs/ and @"src/a b.ts", but not `@src/b.ts` or a@src/c.ts'}
				fileMentions
			/>,
		);
		expect(
			{
				chips: chips(container),
				text: container.textContent,
			},
		).toStrictEqual(
			{
				chips: [
					{
						className: MENTION_FALLBACK_CLASS,
						role: null,
						text: "@src/a.ts",
						hidden: "@",
						icon: true,
						iconSize: "16px",
						folder: false,
					},
					{
						className: MENTION_FALLBACK_CLASS,
						role: null,
						text: "@docs/",
						hidden: "@",
						icon: true,
						iconSize: "16px",
						folder: true,
					},
					{
						className: MENTION_FALLBACK_CLASS,
						role: null,
						text: '@"src/a b.ts"',
						hidden: "@",
						icon: true,
						iconSize: "16px",
						folder: false,
					},
				],
				text: 'fix @src/a.ts now, then @docs/ and @"src/a b.ts", but not @src/b.ts or a@src/c.ts',
			},
		);
	});

	it("leaves @paths as text in a prompt without fileMentions (derived or synthetic rows)", () =>
	{
		const {container} = render(<UserPlainText text="fix @src/a.ts now" />);
		expect(container.querySelectorAll(".epitaxy-link-chip").length).toBe(0);
	});
});

describe("user paragraph per-line RTL spans (upstream cd59f024f We/Je)", () =>
{
	const LINE_CLASS = "block [unicode-bidi:plaintext]";

	function lineSpans(text: string)
	{
		const {container} = render(<UserPlainText text={text} />);
		const paragraph = container.querySelector("p");
		const result = [...(paragraph?.children ?? [])].map((child) => (
		{
			tag: child.tagName,
			className: child.getAttribute("class"),
			group: child.getAttribute("data-code-line-group"),
			html: child.innerHTML,
		}));
		cleanup();
		return result;
	}

	it("splits a paragraph with an RTL letter into one block span per line, each ending in its <br>", () =>
	{
		expect(lineSpans("Hello there\nשלום עולם")).toStrictEqual([
			{
				tag: "SPAN",
				className: LINE_CLASS,
				group: "",
				html: "Hello there<br>",
			},
			{
				tag: "SPAN",
				className: LINE_CLASS,
				group: "",
				html: "שלום עולם",
			},
		]);
	});

	it("keeps a blank line as a span holding only its <br>", () =>
	{
		expect(lineSpans("a\n\nשלום").map((span) => span.html)).toStrictEqual(["a<br>", "<br>", "שלום"]);
	});

	it("draws each line break of a plain (LTR) paragraph as a <br>, leaving no newline text", () =>
	{
		const {container} = render(<UserPlainText text={"a\nb\n\nc"} />);
		const paragraph = container.querySelector("p");
		expect(
			{
				html: paragraph?.innerHTML,
				text: paragraph?.textContent,
			},
		).toStrictEqual(
			{
				html: "a<br>b<br><br>c",
				text: "abc",
			},
		);
	});

	it("splits up to 200 lines", () =>
	{
		expect(lineSpans(`${"ש\n".repeat(199)}ש`).length).toBe(200);
	});

	it("keeps one plain run for one line, no RTL letter, RTL digits only, over 200 lines, over 256 Ki chars, or a multi-line secret", () =>
	{
		expect(
			["שלום", "a\nb", "١٢٣\nabc", `${"ש\n".repeat(200)}ש`, `ש\n${"x".repeat(262144)}`, `שלום\n${PEM}`].map(
				(text) => lineSpans(text).filter((span) => span.group !== null).length,
			),
		).toStrictEqual([0, 0, 0, 0, 0, 0]);
	});

	it("parses code spans per line, so one across a break stays literal backticks", () =>
	{
		const {container} = render(<UserPlainText text={"`a\nשלום`"} />);
		expect(
			{
				code: container.querySelectorAll("code").length,
				text: container.textContent,
			},
		).toStrictEqual(
			{
				code: 0,
				text: "`aשלום`",
			},
		);
	});

	it("puts the prefix chip inside the first line span only", () =>
	{
		const {container} = render(<UserPlainText text={"go\nשלום"} prefix={<b>chip</b>} />);
		expect(
			[...container.querySelectorAll("[data-code-line-group]")].map((span) => (
			{
				chip: span.querySelector("b") !== null,
				text: span.textContent,
			})),
		).toStrictEqual([
			{
				chip: true,
				text: "chip go",
			},
			{
				chip: false,
				text: "שלום",
			},
		]);
	});

	it("splits a text paragraph beside a list", () =>
	{
		const {container} = render(<UserPlainText text={"a\nש\n\n* item"} />);
		expect(container.querySelectorAll("p > [data-code-line-group]").length).toBe(2);
	});
});

describe("user list direction from its first item (upstream cd59f024f K)", () =>
{
	function list(text: string)
	{
		const {container} = render(<UserPlainText text={text} />);
		const element = container.querySelector("ul, ol");
		const result =
		{
			tag: element?.tagName,
			dir: element?.getAttribute("dir") ?? null,
			epitaxy: element?.getAttribute("class")?.startsWith("epitaxy-user-list ") ?? false,
		};
		cleanup();
		return result;
	}

	it("sets dir from the first strong character, skipping leading URLs, mentions and bidi controls", () =>
	{
		expect([
			list("* שלום\n* עולם"),
			list("* https://x.y שלום"),
			list("1. hello"),
			list("* 123"),
			list("* ‫שלום"),
		]).toStrictEqual([
			{
				tag: "UL",
				dir: "rtl",
				epitaxy: true,
			},
			{
				tag: "UL",
				dir: "rtl",
				epitaxy: true,
			},
			{
				tag: "OL",
				dir: "ltr",
				epitaxy: true,
			},
			{
				tag: "UL",
				dir: null,
				epitaxy: true,
			},
			{
				tag: "UL",
				dir: "rtl",
				epitaxy: true,
			},
		]);
	});

	it("isolates an item's numeric lines left to right, up to 200 segments and never inside a multi-line secret", () =>
	{
		const items = (text: string, nonInteractive = false) =>
		{
			const {container} = render(<UserPlainText text={text} nonInteractive={nonInteractive} />);
			const result = [...container.querySelectorAll("li")].map((item) => item.innerHTML);
			cleanup();
			return result;
		};
		const isolated = (text: string, nonInteractive = false) =>
			items(text, nonInteractive).join("").split('<span dir="ltr">').length - 1;
		const numbers = (count: number) =>
			`* ${Array.from(
				{
					length: count,
				},
				() => "123",
			).join("\n")}`;
		const key = `* ${PEM.replace("\n-----END", "\n123\n-----END")}`;
		expect(
			{
				items: items("* שלום\n* 050-123-4567\n* 25%\n* 1, 2\n* #ff0000\n* 10 kg"),
				multiline: items("* שלום\n050-123-4567\nעולם"),
				atCap: isolated(numbers(100)),
				overCap: isolated(numbers(101)),
				secret: isolated(key),
				maskedSecret: isolated(key, true),
			},
		).toStrictEqual(
			{
				items: [
					"שלום",
					'<span dir="ltr">050-123-4567</span>',
					'<span dir="ltr">25%</span>',
					"1, 2",
					"#ff0000",
					"10 kg",
				],
				multiline: ['שלום<br><span dir="ltr">050-123-4567</span><br>עולם'],
				atCap: 100,
				overCap: 0,
				secret: 0,
				maskedSecret: 0,
			},
		);
	});
});
