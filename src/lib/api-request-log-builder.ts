import type {z} from "zod";
import type {ApiRequestLog, ApiRequestSummary, ClassifierArtifactSummary} from "./api-request-log";
import {ApiRequestRecordSchema, ApiRequestShapeRecordSchema} from "./runtime-schemas";

// Server-side: builds a session's request log from its transcript records. Kept apart from `api-request-log.ts` so the
// client, which only parses and resolves the log, doesn't download the transcript schemas.

/** Cheap pre-filter for JSONL lines worth parsing; blobs (the bulky messages) are excluded. */
export function mightBeApiRequestLogLine(line: string): boolean
{
	return line.includes('"type":"api-request"') || line.includes('"type":"api-request-shape"');
}

function toolChanges(previous: readonly string[], current: readonly string[])
{
	const before = new Set(previous);
	const after = new Set(current);
	return {
		added: current.filter((name) => !before.has(name)),
		removed: previous.filter((name) => !after.has(name)),
	};
}

type ClassifierArtifacts = NonNullable<
	NonNullable<
		z.infer<typeof ApiRequestRecordSchema>["params"]["safeguards"]
	>[number]["classifier_context"]["artifacts"]
>;

/** Every artifact the classifier context mentions, by_slug first, then ones known only from by_path or last_publish. */
function summarizeArtifacts(artifacts: ClassifierArtifacts): ClassifierArtifactSummary[]
{
	const summaries = new Map<string, ClassifierArtifactSummary>();
	const entry = (id: string) =>
	{
		let summary = summaries.get(id);
		if (summary === undefined)
		{
			summary =
			{
				id,
				paths: [],
				lastPublish: false,
			};
			summaries.set(id, summary);
		}
		return summary;
	};
	for (const [id, artifact] of Object.entries(artifacts.by_slug))
	{
		const summary = entry(id);
		if (artifact.published_env !== undefined) summary.publishedEnv = artifact.published_env;
		if (artifact.attested !== undefined) summary.attested = artifact.attested;
		const {share} = artifact;
		if (share !== undefined)
		{
			summary.share =
			{
				mode: share.mode,
				...(share.role === undefined
					? {}
					:
						{
							role: share.role,
						}),
				isSharedLive: share.is_shared_live,
				probed: share.probed,
				probeFailed: share.probe_failed === true,
				probeCurrentAccount: share.probe_current_account,
				typeLock: share.type_lock === true,
				livePaths: share.live_paths,
				capabilities: Object.keys(share.capabilities ?? {}),
				grantObserved: share.grant_observed,
			};
		}
	}
	for (const [path, {slug}] of Object.entries(artifacts.by_path)) entry(slug).paths.push(path);
	if (artifacts.last_publish !== undefined) entry(artifacts.last_publish.slug).lastPublish = true;
	return [...summaries.values()];
}

type RequestRecord = z.infer<typeof ApiRequestRecordSchema>;

/** What a session's records say about its API requests, in file order. */
export interface ApiRequestLogState
{
	/** Without `toolChanges`: a shape may be logged after the requests that use it. */
	requests: ApiRequestSummary[];
	shapes: ApiRequestLog["shapes"];
}

export function createApiRequestLogState(): ApiRequestLogState
{
	return {
		requests: [],
		shapes: {},
	};
}

function summarizeRequest(record: RequestRecord): ApiRequestSummary
{
	const {params} = record;
	const summary: ApiRequestSummary =
	{
		id: record.id,
		timestamp: record.timestamp,
		querySource: record.querySource,
		shapeHash: record.shapeHash,
		model: params.model,
		betas: params.betas,
		maxTokens: params.max_tokens,
		thinking: params.thinking,
		effort: params.output_config.effort,
	};
	const classifierContext = params.safeguards?.[0]?.classifier_context;
	if (classifierContext !== undefined) summary.permissionMode = classifierContext.permission_mode;
	const artifacts = classifierContext?.artifacts === undefined ? [] : summarizeArtifacts(classifierContext.artifacts);
	if (artifacts.length > 0) summary.artifacts = artifacts;
	return summary;
}

/**
 * Adds one transcript record to `state`. Records the schemas reject are skipped. Returns the id of the request the
 * record logs, or null when it logs none.
 */
export function addApiRequestLogRecord({requests, shapes}: ApiRequestLogState, record: unknown): string | null
{
	const shape = ApiRequestShapeRecordSchema.safeParse(record);
	if (shape.success)
	{
		shapes[shape.data.shapeHash] =
		{
			shapeHash: shape.data.shapeHash,
			system: shape.data.shape.system.map((block) => block.text),
			tools: shape.data.shape.tools.map((tool) => tool.name),
		};
		return null;
	}
	const parsed = ApiRequestRecordSchema.safeParse(record);
	if (!parsed.success) return null;
	requests.push(summarizeRequest(parsed.data));
	return parsed.data.id;
}

/** The request log of the records added so far. It stays as it is when more are added. */
export function apiRequestLogOf(state: ApiRequestLogState): ApiRequestLog
{
	const requests: ApiRequestLog["requests"] = {};
	const shapes =
	{
		...state.shapes,
	};
	const previousShapeBySource = new Map<string, string>();
	for (const request of state.requests)
	{
		const {id, querySource, shapeHash} = request;
		const previousHash = previousShapeBySource.get(querySource);
		const previousShape = previousHash === undefined ? undefined : shapes[previousHash];
		const currentShape = shapes[shapeHash];
		requests[id] =
			previousHash !== shapeHash && previousShape !== undefined && currentShape !== undefined
				?
					{
						...request,
						toolChanges: toolChanges(previousShape.tools, currentShape.tools),
					}
				: request;
		previousShapeBySource.set(querySource, shapeHash);
	}
	return {
		requests,
		shapes,
	};
}

/** The request log carried by a session's records, in file order. */
export function buildApiRequestLog(records: readonly unknown[]): ApiRequestLog
{
	const state = createApiRequestLogState();
	for (const record of records) addApiRequestLogRecord(state, record);
	return apiRequestLogOf(state);
}
