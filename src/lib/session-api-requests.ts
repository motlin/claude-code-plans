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
import
{
	addApiRequestLocation,
	addApiRequestMessageLocation,
	createApiRequestLocations,
	mightHoldApiRequestMessage,
	NOT_FOUND,
	readApiRequestMessages,
	type ApiRequestLocations,
} from "./api-request-messages-builder";
import type * as schema from "./db/schema";
import {defined} from "./defined";
import {foldJsonl, IncrementalJsonlCache, type JsonlFold} from "./incremental-jsonl";
import {errnoCode} from "./narrow";
import {parseTranscriptLine, transcriptFilePath} from "./structured-transcript";

type IndexDb = BetterSQLite3Database<typeof schema>;

const EMPTY_LOG: ApiRequestLog =
{
	requests: {},
	shapes: {},
};

/** A session's request log, and where its transcript holds the messages those requests sent. */
interface ApiRequestState
{
	log: ApiRequestLogState;
	locations: ApiRequestLocations;
}

const API_REQUEST_FOLD: JsonlFold<ApiRequestState> =
{
	create: () => (
	{
		log: createApiRequestLogState(),
		locations: createApiRequestLocations(),
	}),
	terminatedLinesOnly: true,
	add({log, locations}, line, range)
	{
		const mightBeLog = mightBeApiRequestLogLine(line);
		if (!mightBeLog && !mightHoldApiRequestMessage(line)) return;
		const record = parseTranscriptLine(line);
		if (record === undefined) return;
		const requestId = mightBeLog ? addApiRequestLogRecord(log, record) : null;
		if (requestId === null) addApiRequestMessageLocation(locations, record, range);
		else addApiRequestLocation(locations, requestId, range);
	},
};

/** Each entry holds only a session's request summaries, shapes and byte ranges, not its transcript or message bodies. */
const API_REQUEST_CACHE_ENTRIES = 64;

const apiRequestCache = new IncrementalJsonlCache<ApiRequestState>(API_REQUEST_CACHE_ENTRIES);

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
	return apiRequestCache.exclusive(filePath, async () =>
		unlessMissing(EMPTY_LOG, async () =>
			apiRequestLogOf((await foldJsonl(filePath, API_REQUEST_FOLD, apiRequestCache)).log),
		),
	);
}

/**
 * The messages one request appended after its kept prefix. Once the session's request log has been read, this reads
 * only what was appended since and the records that hold those messages. When a rewrite moved one of them, the
 * locations are rebuilt from the whole file.
 */
export async function readSessionApiRequestMessages(
	db: IndexDb,
	id: string,
	requestId: string,
): Promise<ApiRequestMessages>
{
	const filePath = transcriptFilePath(db, id);
	if (!filePath) return NOT_FOUND;
	const read = async () =>
	{
		const {locations} = await foldJsonl(filePath, API_REQUEST_FOLD, apiRequestCache);
		return readApiRequestMessages(filePath, locations, requestId);
	};
	return apiRequestCache.exclusive(filePath, async () =>
		unlessMissing(NOT_FOUND, async () =>
		{
			const messages = await read();
			if (messages !== null) return messages;
			apiRequestCache.delete(filePath);
			return defined(await read(), "Locations just built from the transcript hold its records");
		}),
	);
}
