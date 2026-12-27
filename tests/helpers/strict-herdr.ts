import {z} from "zod";
import type {HerdrRequester} from "../../src/lib/herdr/panes";
import requestSchema from "../fixtures/herdr-request-schema.json";

/**
 * Makes a fake herdr refuse the requests the real one refuses, by herdr's own request schema.
 * `scripts/herdr-request-schema.jq` writes the schema fixture, which covers only the methods the app sends.
 */

const RequestSchema = z.object(
	{
		id: z.string(),
		method: z.string(),
		params: z.record(z.string(), z.unknown()),
	},
);

/** The fixture is typed by its literal contents, which are narrower than a JSON Schema document. */
const JsonSchema = z.custom<Parameters<typeof z.fromJSONSchema>[0]>();

const paramsSchemas = new Map(
	Object.entries(requestSchema.params).map(([method, params]) => [
		method,
		z.fromJSONSchema(
			JsonSchema.parse(
				{
					...params,
					$defs: requestSchema.$defs,
				},
			),
		),
	]),
);

function describeIssues(error: z.ZodError, prefix: string[]): string
{
	return error.issues.map(({path, message}) => `${[...prefix, ...path].join(".")}: ${message}`).join("; ");
}

/** Why herdr refuses this request, or null when it fits the schema. */
export function refusalMessage(request: unknown): string | null
{
	const envelope = RequestSchema.safeParse(request);
	if (!envelope.success) return describeIssues(envelope.error, []);
	const {method, params} = envelope.data;
	const schema = paramsSchemas.get(method);
	if (schema === undefined) return `unknown method ${method}`;
	const parsed = schema.safeParse(params);
	return parsed.success ? null : `${method} ${describeIssues(parsed.error, ["params"])}`;
}

/** The response line herdr sends for a request line: `result`, or an error when the request does not fit. */
export function answerHerdrLine(line: string, result: object): string
{
	const request: unknown = JSON.parse(line);
	const message = refusalMessage(request);
	const response =
		message === null
			?
				{
					id: RequestSchema.parse(request).id,
					result,
				}
			:
				{
					id: "",
					error:
					{
						code: "invalid_request",
						message,
					},
				};
	return `${JSON.stringify(response)}\n`;
}

/** Wraps a fake requester, which then sees only the requests that fit the schema. */
export function strictHerdrRequester(fake: HerdrRequester): HerdrRequester
{
	return async (request, ...rest) =>
	{
		// Like the client, which sends empty params when a request omits them.
		const message = refusalMessage(
			{
				params: {},
				...request,
			},
		);
		return message === null
			? fake(request, ...rest)
			:
				{
					ok: false,
					code: "invalid_request",
					message,
				};
	};
}

/** Wraps the fake requester among a handler's dependencies. */
export function strictHerdr<
	Dependencies extends
	{
		request: HerdrRequester;
	},
>(dependencies: Dependencies): Dependencies
{
	return {
		...dependencies,
		request: strictHerdrRequester(dependencies.request),
	};
}
