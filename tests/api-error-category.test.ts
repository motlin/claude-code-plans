import {describe, expect, it} from "vite-plus/test";
import
{
	apiErrorIcon,
	autoCompactFailed,
	classifyApiError,
	errorCopy,
	refusalPassthrough,
	type ApiErrorInput,
} from "../src/lib/api-error-category";

const VIEWER =
{
	canRewind: false,
	canRetry: false,
	hasComposer: false,
} as const;

function classify(input: Partial<ApiErrorInput>)
{
	return classifyApiError(
		{
			text: "",
			...input,
		},
	);
}

describe("classifyApiError", () =>
{
	it("reads every local JSONL specimen into upstream's category", () =>
	{
		expect([
			classify(
				{
					text: "API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.",
				},
			),
			classify(
				{
					text: "Can't reach the API server — check your internet connection, VPN, or proxy (ENOTFOUND)",
				},
			),
			classify(
				{
					text: "API Error: Connection lost mid-response · check your network",
				},
			),
			classify(
				{
					text: "API Error: Your computer went to sleep mid-response · send a message to retry",
				},
			),
			classify(
				{
					text: "API Error: The response stopped arriving · retry in a moment",
				},
			),
			classify(
				{
					text: "Login expired · Please run /login",
					code: "authentication_failed",
					status: 401,
				},
			),
			classify(
				{
					text: "",
					stopReason: "refusal",
				},
			),
			classify(
				{
					text: 'API Error: 413 {"type":"error","error":{"type":"request_too_large","message":"Request too large"}}',
				},
			),
			classify(
				{
					text: "API Error: 400 messages.0.content.1.image.source.base64.data: At least one of the image dimensions exceed max allowed size: 2576 pixels exceeds the dimension limit of 2000 pixels",
				},
			),
			classify(
				{
					text: "Something odd happened",
					status: 500,
				},
			),
			classify(
				{
					text: "Something odd happened",
				},
			),
		]).toStrictEqual([
			"overloaded",
			"network",
			"network",
			"stream_idle_timeout",
			"stream_idle_timeout",
			"auth",
			"usage_policy",
			"request_too_large",
			"image_dimension",
			"server_error",
			"unknown",
		]);
	});

	it("follows upstream's MQ order: refusal, usage-limit text, the He codes, the text table, the apiErrorType, the code map, then the status", () =>
	{
		expect([
			classify(
				{
					text: "API Error: 529 Overloaded",
					stopReason: "refusal",
				},
			),
			classify(
				{
					text: "You've hit your weekly limit · resets Oct 20 at 4am",
					code: "overloaded_error",
				},
			),
			classify(
				{
					text: "Request too large",
					code: "overloaded_error",
				},
			),
			classify(
				{
					text: "Request too large",
					code: "server_error",
				},
			),
			classify(
				{
					text: "nothing recognisable",
					code: "billing_error",
					status: 500,
				},
			),
			classify(
				{
					text: "nothing recognisable",
					code: "verification_required",
				},
			),
			classify(
				{
					text: "API Error: 429 nothing recognisable",
				},
			),
			classify(
				{
					text: "nothing recognisable",
					status: 403,
				},
			),
			classify(
				{
					text: "nothing recognisable",
					status: 413,
				},
			),
			classify(
				{
					text: "nothing recognisable",
					status: 422,
				},
			),
			classify(
				{
					text: "nothing recognisable",
					status: 402,
				},
			),
			classify(
				{
					text: "nothing recognisable",
					status: 529,
				},
			),
			classify(
				{
					text: "HTTP 503 nothing recognisable",
				},
			),
			classify(
				{
					text: '{"type":"error","error":{"type":"invalid_request_error"}}',
				},
			),
			classify(
				{
					text: "Prompt is too long",
				},
			),
			classify(
				{
					text: "Claude Code returned an error result: exceeded the 32000 output token maximum",
				},
			),
			classify(
				{
					text: "Prompt is too long · automatic compaction failed: x",
					code: "invalid_request",
					status: 400,
				},
			),
			classify(
				{
					text: "nothing recognisable",
					errorType: "rate_limit_error",
					code: "billing_error",
				},
			),
			classify(
				{
					text: "Request too large",
					errorType: "overloaded_error",
				},
			),
			classify(
				{
					text: "nothing recognisable",
					errorType: "authentication_error",
					status: 500,
				},
			),
			classify(
				{
					text: "nothing recognisable",
					errorType: "some_new_error",
					status: 500,
				},
			),
		]).toStrictEqual([
			"usage_policy",
			"rate_limit",
			"overloaded",
			"request_too_large",
			"billing",
			"unknown",
			"server_rate_limit",
			"permission",
			"request_too_large",
			"invalid_request",
			"billing",
			"overloaded",
			"server_error",
			"invalid_request",
			"context_length",
			"output_token_limit",
			"context_length",
			"server_rate_limit",
			"request_too_large",
			"auth",
			"server_error",
		]);
	});
});

describe("autoCompactFailed", () =>
{
	it("reads the CLI's automatic-compaction-failed suffix and nothing else", () =>
	{
		expect([
			autoCompactFailed("Prompt is too long · automatic compaction failed: summary request timed out"),
			autoCompactFailed("API Error: Prompt is too long · automatic compaction failed: x"),
			autoCompactFailed("Prompt is too long"),
			autoCompactFailed(
				"Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row.",
			),
		]).toStrictEqual([true, true, false, false]);
	});
});

describe("upstream's effort cap and model version gate", () =>
{
	const EFFORT =
		'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"Invalid effort level: max"}}';
	const VERSION = "API Error: 400 Claude Code 2.1.0 does not support this model; version 2.2.0 or newer is required";

	it("classifies a 400 whose message starts with Invalid effort level, or with the version gate", () =>
	{
		expect([
			classify(
				{
					text: EFFORT,
				},
			),
			classify(
				{
					text: "API Error: 400 Invalid effort level: max",
				},
			),
			classify(
				{
					text: VERSION,
				},
			),
			classify(
				{
					text: "API Error: 500 Invalid effort level: max",
				},
			),
			classify(
				{
					text: "API Error: 400 Something mentions Invalid effort level",
				},
			),
		]).toStrictEqual([
			"effort_cap_exceeded",
			"effort_cap_exceeded",
			"model_version_unsupported",
			"server_error",
			"invalid_request",
		]);
	});

	it("gives each upstream's headline and hint", () =>
	{
		expect([
			errorCopy("effort_cap_exceeded", VIEWER),
			errorCopy(
				"model_version_unsupported",
				{
					...VIEWER,
					text: VERSION,
				},
			),
		]).toStrictEqual([
			{
				headline: "Your organization limits effort for this model",
				markerLabel: "Your organization limits effort for this model",
				hint: "Contact your admin to change this limit.",
				rewindHelps: false,
				detailsVerdict: "drop",
			},
			{
				headline: "This model needs a newer version of Claude Code",
				markerLabel: "This model needs a newer version of Claude Code",
				hint: "This session is on Claude Code 2.1.0. This model needs 2.2.0 or newer. You can pick a different model, or update Claude Code or the Claude desktop app, then start a new session.",
				rewindHelps: false,
				detailsVerdict: "keep",
			},
		]);
	});
});

describe("errorCopy", () =>
{
	it("gives the viewer upstream's no-rewind, no-composer copy for each specimen category", () =>
	{
		expect([
			errorCopy("overloaded", VIEWER),
			errorCopy("network", VIEWER),
			errorCopy("stream_idle_timeout", VIEWER),
			errorCopy("auth", VIEWER),
			errorCopy("usage_policy", VIEWER),
			errorCopy("request_too_large", VIEWER),
			errorCopy("image_dimension", VIEWER),
			errorCopy("server_error", VIEWER),
			errorCopy("unknown", VIEWER),
		]).toStrictEqual([
			{
				headline: "Service is busy",
				markerLabel: "Service was busy",
				hint: "This is usually temporary.",
				rewindHelps: false,
				detailsVerdict: "drop",
			},
			{
				headline: "Connection problem",
				markerLabel: "Connection problem",
				hint: "Check your internet connection, VPN, or proxy.",
				rewindHelps: false,
				detailsVerdict: "keep",
			},
			{
				headline: "Connection went idle",
				markerLabel: "Connection went idle",
				hint: "The response stopped before finishing. This is usually temporary.",
				rewindHelps: false,
				detailsVerdict: "drop",
			},
			{
				headline: "Authentication failed",
				markerLabel: "Authentication failed",
				hint: "Sign in again to continue.",
				rewindHelps: false,
				detailsVerdict: "drop",
			},
			{
				headline: "Message flagged",
				markerLabel: "Message flagged",
				hint: "Claude’s safeguards flagged this message. This sometimes happens in safe, normal sessions. Switch models to continue.",
				learnMoreUrl: "https://www.anthropic.com/legal/aup",
				rewindHelps: true,
				detailsVerdict: "describe",
			},
			{
				headline: "Request is too large",
				markerLabel: "Request is too large",
				hint: "An attachment is too large. Start a new session to continue.",
				rewindHelps: true,
				detailsVerdict: "drop",
			},
			{
				headline: "Image is too large",
				markerLabel: "Image is too large",
				hint: "An image in this session is too large to send. Start a new session to continue.",
				rewindHelps: true,
				detailsVerdict: "drop",
			},
			{
				headline: "Server error",
				markerLabel: "Server error",
				hint: "The server returned an error while handling this message. It’s usually temporary.",
				rewindHelps: false,
				detailsVerdict: "drop",
			},
			{
				headline: "An API error occurred",
				markerLabel: "An API error occurred",
				hint: "Try sending your message again.",
				rewindHelps: false,
				detailsVerdict: "keep",
			},
		]);
	});

	it("picks the retry, without-retry, or no-rewind hint the way upstream's card does", () =>
	{
		expect([
			errorCopy(
				"network",
				{
					canRewind: false,
					canRetry: true,
					hasComposer: true,
				},
			).hint,
			errorCopy(
				"network",
				{
					canRewind: false,
					canRetry: false,
					hasComposer: true,
				},
			).hint,
			errorCopy(
				"server_rate_limit",
				{
					canRewind: false,
					canRetry: false,
					hasComposer: true,
				},
			).hint,
			errorCopy("server_rate_limit", VIEWER).markerLabel,
			errorCopy("context_length", VIEWER).markerLabel,
			errorCopy("context_length", VIEWER).hint,
			errorCopy(
				"context_length",
				{
					canRewind: true,
					canRetry: false,
					hasComposer: true,
					compactOffered: true,
					autoCompactTried: false,
				},
			).hint,
			errorCopy(
				"context_length",
				{
					canRewind: true,
					canRetry: false,
					hasComposer: true,
					compactOffered: true,
					autoCompactTried: true,
				},
			).hint,
			errorCopy(
				"context_length",
				{
					canRewind: false,
					canRetry: false,
					hasComposer: true,
					compactOffered: true,
					autoCompactTried: false,
				},
			).hint,
			errorCopy(
				"context_length",
				{
					canRewind: false,
					canRetry: false,
					hasComposer: true,
					compactOffered: true,
					autoCompactTried: true,
				},
			).hint,
			errorCopy(
				"context_length",
				{
					canRewind: true,
					canRetry: false,
					hasComposer: true,
					compactOffered: false,
					autoCompactTried: false,
				},
			).hint,
			errorCopy(
				"context_length",
				{
					canRewind: true,
					canRetry: false,
					hasComposer: true,
					compactOffered: false,
					autoCompactTried: true,
				},
			).hint,
			errorCopy(
				"context_length",
				{
					canRewind: false,
					canRetry: false,
					hasComposer: true,
					compactOffered: false,
					autoCompactTried: false,
				},
			).hint,
			errorCopy(
				"context_length",
				{
					canRewind: false,
					canRetry: false,
					hasComposer: true,
					compactOffered: false,
					autoCompactTried: true,
				},
			).hint,
			errorCopy(
				"auth",
				{
					canRewind: false,
					canRetry: false,
					hasComposer: true,
				},
			).hint,
		]).toStrictEqual([
			"Check your internet connection, VPN, or proxy and try again.",
			"Check your internet connection, VPN, or proxy, then send a message to try again.",
			"Too many requests right now. Wait a moment, then send a message to try again.",
			"Server was temporarily limiting requests",
			"Context window was full",
			"Start a new session to keep working.",
			"Compact this session to summarize earlier messages and keep working, or rewind.",
			"Compacting automatically didn’t help. Compact again, rewind, or start a new session.",
			"Compact this session to summarize earlier messages and keep working.",
			"Compacting automatically didn’t help. Compact again, or start a new session.",
			"Rewind to an earlier message, or start a new session.",
			"Compacting automatically didn’t help. Rewind, or start a new session.",
			"Start a new session to keep working.",
			"Compacting automatically didn’t help. Start a new session.",
			"Sign in again to continue.",
		]);
	});
});

describe("refusalPassthrough", () =>
{
	it("strips upstream's API Error prefix, the Request and Message ID trailer, and the Details category", () =>
	{
		expect(
			refusalPassthrough(
				"API Error: Opus 5.5's safeguards flagged this message.\n\nDouble press esc to edit your last message.\n\nDetails: `[reasoning_extraction]`\n\nRequest ID: req_011Cg3aaz5pqLrbAkP1N2VfL\n\nMessage ID: msg_011Cg3aazSfAjcBCjdnsHbjz",
			),
		).toStrictEqual(
			{
				body: "Opus 5.5's safeguards flagged this message.\n\nDouble press esc to edit your last message.",
				category: "reasoning_extraction",
			},
		);
	});

	it("keeps the whole body when there is no Details line", () =>
	{
		expect(refusalPassthrough("API Error Claude's safeguards flagged this message.")).toStrictEqual(
			{
				body: "Claude's safeguards flagged this message.",
			},
		);
	});

	it("is undefined for a blank text", () =>
	{
		expect(refusalPassthrough("API Error:  ")).toBeUndefined();
	});
});

describe("apiErrorIcon", () =>
{
	it("picks upstream's card icon per category: the usage gauge for both usage limits, the warning for the rest", () =>
	{
		const categories = [
			"rate_limit",
			"extra_usage_required",
			"server_rate_limit",
			"network",
			"overloaded",
			"auth",
			"unknown",
		] as const;

		expect(categories.map((category) => [category, apiErrorIcon(category)])).toStrictEqual([
			["rate_limit", "usage"],
			["extra_usage_required", "usage"],
			["server_rate_limit", "warning"],
			["network", "warning"],
			["overloaded", "warning"],
			["auth", "warning"],
			["unknown", "warning"],
		]);
	});
});
