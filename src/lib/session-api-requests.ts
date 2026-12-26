import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import type {ApiRequestLog} from "./api-request-log";
import
{
	addApiRequestLogRecord,
	apiRequestLogOf,
	createApiRequestLogState,
	mightBeApiRequestLogLine,
	type ApiRequestLogState,
} from "./api-request-log-builder";
import type {ApiRequestMessages} from "./api-request-messages";
import {collectApiRequestMessages, NOT_FOUND} from "./api-request-messages-builder";
import type * as schema from "./db/schema";
import {foldJsonl, IncrementalJsonlCache, type JsonlFold} from "./incremental-jsonl";
import {errnoCode} from "./narrow";
import {parseTranscriptLine, transcriptFilePath} from "./structured-transcript";

type IndexDb = BetterSQLite3Database<typeof schema>;

const EMPTY_LOG: ApiRequestLog =
{
	requests: {},
	shapes: {},
};

const API_REQUEST_LOG_FOLD: JsonlFold<ApiRequestLogState> =
{
	create: createApiRequestLogState,
	terminatedLinesOnly: true,
	add(state, line)
	{
		if (mightBeApiRequestLogLine(line)) addApiRequestLogRecord(state, parseTranscriptLine(line));
	},
};

/** Each entry holds only a session's request summaries and shapes, not its transcript or message bodies. */
const API_REQUEST_LOG_CACHE_ENTRIES = 64;

const apiRequestLogCache = new IncrementalJsonlCache<ApiRequestLogState>(API_REQUEST_LOG_CACHE_ENTRIES);

/** What `read` resolves to, or `missing` when the transcript it reads doesn't exist. */
async function unlessMissing<T>(missing: T, read: () => Promise<T>): Promise<T>
{
	try
	{
		return await read();
	}
	catch (error)
	{
		if (errnoCode(error) === "ENOENT") return missing;
		throw error;
	}
}

/**
 * The whole session's API request log. The transcript window may start after
 * the shape a request was sent with, so a Request disclosure asks for this
 * instead of resolving against the records it holds. The first call streams
 * the whole file; later ones read only what was appended since.
 */
export async function readSessionApiRequestLog(db: IndexDb, id: string): Promise<ApiRequestLog>
{
	const filePath = transcriptFilePath(db, id);
	if (!filePath) return EMPTY_LOG;
	return apiRequestLogCache.exclusive(filePath, async () =>
		unlessMissing(EMPTY_LOG, async () =>
			apiRequestLogOf(await foldJsonl(filePath, API_REQUEST_LOG_FOLD, apiRequestLogCache)),
		),
	);
}

/** The messages one request appended after its kept prefix, read by hash from the session's blobs. */
export async function readSessionApiRequestMessages(
	db: IndexDb,
	id: string,
	requestId: string,
): Promise<ApiRequestMessages>
{
	const filePath = transcriptFilePath(db, id);
	if (!filePath) return NOT_FOUND;
	return unlessMissing(NOT_FOUND, async () => collectApiRequestMessages(filePath, requestId));
}
