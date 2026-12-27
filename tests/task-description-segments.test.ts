import {describe, expect, it} from "vite-plus/test";
import
{
	noticeArtifactSegments,
	plainSegmentsText,
	stepDescriptionSegments,
	taskDescriptionSegments,
} from "../src/lib/task-description-segments";

const UUID = "0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d";

describe("taskDescriptionSegments", () =>
{
	it("turns the word artifact before an upstream-valid artifact URL into a link and drops the URL, as upstream's dj/iP do", () =>
	{
		const vanity = "https://claude.ai/code/artifact/my-page-0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d";
		const link = (href: string) => taskDescriptionSegments(`Publish artifact ${href} now`, "local_agent");
		const linked = (href: string) => [
			"Publish ",
			{
				word: "artifact",
				href,
			},
			" now",
		];
		expect(
			{
				uuid: link(`https://claude.ai/code/artifact/${UUID}`),
				vanity: link(vanity),
				frame: link(`https://claude.ai/code/frame/${UUID}`),
				bare: link(`https://claude.ai/artifact/${UUID}`),
				preview: link(`https://preview.claude.ai/code/artifact/${UUID}`),
				base58: link("https://claude.ai/code/artifact/1A2b3C4d5E6f7G8h9J1k2L"),
				query: link(`https://claude.ai/code/artifact/${UUID}?v=2#top`),
				shortSlug: link("https://claude.ai/code/artifact/fab1"),
				base58TooLarge: link("https://claude.ai/code/artifact/zzzzzzzzzzzzzzzzzzzzzz"),
				badVanity: link(`https://claude.ai/code/artifact/my.page-${UUID}`),
				trailingSlash: link(`https://claude.ai/code/artifact/${UUID}/`),
				http: link(`http://claude.ai/code/artifact/${UUID}`),
				otherHost: link(`https://www.claude.ai/code/artifact/${UUID}`),
				credentials: link(`https://user:pw@claude.ai/code/artifact/${UUID}`),
			},
		).toStrictEqual(
			{
				uuid: linked(`https://claude.ai/code/artifact/${UUID}`),
				vanity: linked(vanity),
				frame: linked(`https://claude.ai/code/frame/${UUID}`),
				bare: linked(`https://claude.ai/artifact/${UUID}`),
				preview: linked(`https://preview.claude.ai/code/artifact/${UUID}`),
				base58: linked("https://claude.ai/code/artifact/1A2b3C4d5E6f7G8h9J1k2L"),
				query: linked(`https://claude.ai/code/artifact/${UUID}?v=2#top`),
				shortSlug: undefined,
				base58TooLarge: undefined,
				badVanity: undefined,
				trailingSlash: undefined,
				http: undefined,
				otherHost: undefined,
				credentials: undefined,
			},
		);
	});

	it("keeps the text after the link and matches the plural word case-insensitively", () =>
	{
		expect(
			taskDescriptionSegments(
				"Review Artifacts https://claude.ai/artifact/1b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d then ship",
				"local_agent",
			),
		).toStrictEqual([
			"Review ",
			{
				word: "Artifacts",
				href: "https://claude.ai/artifact/1b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
			},
			" then ship",
		]);
	});

	it("keeps an artifact URL with no artifact word before it as text", () =>
	{
		expect(
			taskDescriptionSegments(
				"See https://claude.ai/artifact/2b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d and artifact https://claude.ai/artifact/3b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
				"local_agent",
			),
		).toStrictEqual([
			"See https://claude.ai/artifact/2b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d and ",
			{
				word: "artifact",
				href: "https://claude.ai/artifact/3b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
			},
		]);
	});

	it("leaves local_bash descriptions alone", () =>
	{
		expect(
			taskDescriptionSegments(
				"Publish artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
				"local_bash",
			),
		).toBe(undefined);
	});

	it("returns undefined when no artifact link was made", () =>
	{
		expect(
			{
				plain: taskDescriptionSegments("see https://example.com", "local_agent"),
				bare:
					taskDescriptionSegments(
						"artifact https://claude.ai/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
						null,
					) === undefined,
				noUrl: taskDescriptionSegments("Publish artifact", "local_agent"),
			},
		).toStrictEqual(
			{
				plain: undefined,
				bare: false,
				noUrl: undefined,
			},
		);
	});

	it("scans and trims URLs like upstream's Cu/Du: one trailing punctuation mark, then unmatched closing parens", () =>
	{
		const link =
		{
			word: "artifact",
			href: "https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
		};
		expect(
			{
				dot: taskDescriptionSegments(
					"Publish artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d.",
					"local_agent",
				),
				paren: taskDescriptionSegments(
					"(see artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d)",
					"local_agent",
				),
				apostrophe: taskDescriptionSegments(
					"artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d'",
					"local_agent",
				),
				quoted: taskDescriptionSegments(
					'artifact "https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d"',
					"local_agent",
				),
			},
		).toStrictEqual(
			{
				dot: ["Publish ", link, "."],
				paren: ["(see ", link, ")"],
				apostrophe: undefined,
				quoted: undefined,
			},
		);
	});

	it("joins text and link words without URLs, as upstream's NA does", () =>
	{
		expect(
			plainSegmentsText([
				"Publish ",
				{
					word: "artifact",
					href: "https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
				},
				" now",
			]),
		).toBe("Publish artifact now");
	});
});

describe("stepDescriptionSegments", () =>
{
	it("links like taskDescriptionSegments but refuses text or hrefs with invisible or control characters, as upstream's Pme does", () =>
	{
		expect(
			{
				clean: stepDescriptionSegments(
					"Publish artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
					"local_agent",
				),
				bidi: stepDescriptionSegments(
					"Publish\u202e artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
					"local_agent",
				),
				zeroWidth: stepDescriptionSegments(
					"Publish artifact\u200b https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
					"local_agent",
				),
				trailing: stepDescriptionSegments(
					"Publish artifact https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d then\u2800",
					"local_agent",
				),
			},
		).toStrictEqual(
			{
				clean: [
					"Publish ",
					{
						word: "artifact",
						href: "https://claude.ai/code/artifact/0b5c6a7e-1d2f-4a3b-9c8d-7e6f5a4b3c2d",
					},
				],
				bidi: undefined,
				zeroWidth: undefined,
				trailing: undefined,
			},
		);
	});
});

describe("noticeArtifactSegments", () =>
{
	it("replaces each artifact URL with its href and id and keeps everything else as text", () =>
	{
		const first = `https://claude.ai/artifact/${UUID}`;
		const secondId = "1B5C6A7E-1d2f-4a3b-9c8d-7e6f5a4b3c2d";
		const second = `https://claude.ai/code/artifact/${secondId}?v=2`;
		const firstArtifact =
		{
			href: first,
			id: UUID,
		};
		const secondArtifact =
		{
			href: second,
			id: secondId,
		};
		const prefixed = `https://claude.ai/artifact/my-page-${UUID}`;
		const prefixedBase58 = "https://claude.ai/code/artifact/my-page-1A2b3C4d5E6f7G8h9J1k2L";
		const slug = "https://claude.ai/artifact/my-page";
		expect(
			{
				one: noticeArtifactSegments(`Monitor for ${first} didn't resume: gone`),
				two: noticeArtifactSegments(`${first} and (${second}).`),
				otherUrl: noticeArtifactSegments("See https://example.com/docs for more"),
				mixed: noticeArtifactSegments(`https://example.com/docs then ${first}`),
				plain: noticeArtifactSegments("Compacted while idle"),
				prefixed: noticeArtifactSegments(prefixed),
				prefixedBase58: noticeArtifactSegments(prefixedBase58),
				slug: noticeArtifactSegments(slug),
			},
		).toStrictEqual(
			{
				one: ["Monitor for ", firstArtifact, " didn't resume: gone"],
				two: [firstArtifact, " and (", secondArtifact, ")."],
				otherUrl: ["See https://example.com/docs for more"],
				mixed: ["https://example.com/docs then ", firstArtifact],
				plain: ["Compacted while idle"],
				prefixed: [
					{
						href: prefixed,
						id: UUID,
					},
				],
				prefixedBase58: [
					{
						href: prefixedBase58,
						id: "1A2b3C4d5E6f7G8h9J1k2L",
					},
				],
				slug: [
					{
						href: slug,
						id: "my-page",
					},
				],
			},
		);
	});
});
