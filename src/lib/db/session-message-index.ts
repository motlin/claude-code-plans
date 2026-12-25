import {and, eq, inArray, sql, type SQL} from "drizzle-orm";
import type {BetterSQLite3Database} from "drizzle-orm/better-sqlite3";
import {yieldToEventLoop} from "../cooperative-queue";
import * as schema from "./schema";

type IndexDb = BetterSQLite3Database<typeof schema>;

export interface IndexedMessage
{
	sessionId: string;
	messageIndex: number;
	role: "user" | "assistant";
	text: string | null;
}

// Four bound values per row keep each insert below SQLite's historical 999-variable limit.
const BATCH_MESSAGES = 200;
/** Tokenizing costs time per character: about 10 ms for this many. One longer message still goes in a batch alone. */
const BATCH_CHARACTERS = 256 * 1024;

/** Prefix of the metadata keys naming the sessions whose message rows are only partly written. */
const PARTIAL_PREFIX = "partial-messages:v1:";

/** Whether `sessionId`'s message rows are only partly written, so a reader must not take them for its transcript. */
export function hasPartialMessages(sessionId: SQL): SQL
{
	return sql`EXISTS (SELECT 1 FROM metadata AS partial WHERE partial.key = ${PARTIAL_PREFIX} || ${sessionId})`;
}

function markPartial(db: IndexDb, sessionId: string): void
{
	db.insert(schema.metadata)
		.values(
			{
				key: `${PARTIAL_PREFIX}${sessionId}`,
				value: "1",
			},
		)
		.onConflictDoNothing()
		.run();
}

function clearPartial(db: IndexDb, sessionId: string): void
{
	db.delete(schema.metadata)
		.where(eq(schema.metadata.key, `${PARTIAL_PREFIX}${sessionId}`))
		.run();
}

export function deleteSessionMessages(db: IndexDb, sessionId: string): void
{
	db.run(sql`DELETE FROM message_content WHERE session_id = ${sessionId}`);
	db.delete(schema.sessionMessages).where(eq(schema.sessionMessages.sessionId, sessionId)).run();
	clearPartial(db, sessionId);
}

/** Whether the session's rows are complete and exactly as many as an earlier write left. */
export function hasExactlyMessageRows(
	db: IndexDb,
	sessionId: string,
	expected:
	{
		messages: number;
		content: number;
	},
): boolean
{
	const stored = db.get<
	{
		messages: number;
		content: number;
		partial: number;
	}>(
		sql`SELECT
			(SELECT count(*) FROM session_messages WHERE session_id = ${sessionId}) AS messages,
			(SELECT count(*) FROM message_content WHERE session_id = ${sessionId}) AS content,
			${hasPartialMessages(sql`${sessionId}`)} AS partial`,
	);
	return stored.partial === 0 && stored.messages === expected.messages && stored.content === expected.content;
}

function batchEnd(messages: readonly IndexedMessage[], start: number): number
{
	let characters = 0;
	let end = start;
	while (end < messages.length && end - start < BATCH_MESSAGES)
	{
		characters += messages[end]?.text?.length ?? 0;
		if (end > start && characters > BATCH_CHARACTERS) break;
		end++;
	}
	return end;
}

/** The messages of `batch` whose stored row or search row is missing or different. */
function changedMessages(db: IndexDb, sessionId: string, batch: readonly IndexedMessage[]): IndexedMessage[]
{
	const first = batch[0]?.messageIndex;
	const last = batch.at(-1)?.messageIndex;
	if (first === undefined || last === undefined) return [];
	const stored = new Map(
		db
			.all<
			{
				messageIndex: number;
				role: string;
				text: string | null;
				content: string | null;
			}>(sql`
				SELECT m.message_index AS messageIndex, m.role, m.text, c.content
				FROM session_messages m
				LEFT JOIN message_content c ON c.session_id = m.session_id AND c.message_index = m.message_index
				WHERE m.session_id = ${sessionId} AND m.message_index BETWEEN ${first} AND ${last}
			`)
			.map((row) => [row.messageIndex, row]),
	);
	return batch.filter(({messageIndex, role, text}) =>
	{
		const row = stored.get(messageIndex);
		return row?.role !== role || row.text !== text || row.content !== text;
	});
}

function deleteMessages(db: IndexDb, sessionId: string, indexes: number[]): void
{
	db.run(sql`DELETE FROM message_content WHERE session_id = ${sessionId} AND message_index IN ${indexes}`);
	db.delete(schema.sessionMessages)
		.where(
			and(eq(schema.sessionMessages.sessionId, sessionId), inArray(schema.sessionMessages.messageIndex, indexes)),
		)
		.run();
}

function insertMessages(db: IndexDb, sessionId: string, messages: IndexedMessage[]): void
{
	const indexes = messages.map((message) => message.messageIndex);
	db.insert(schema.sessionMessages).values(messages).run();
	db.run(
		sql`INSERT INTO message_content(session_id, message_index, content)
			SELECT session_id, message_index, text FROM session_messages
			WHERE session_id = ${sessionId} AND message_index IN ${indexes} AND text IS NOT NULL
			ORDER BY message_index`,
	);
}

/** Deletes up to one batch of the session's rows from message `length` on; false when none were left. */
function deleteTailBatch(db: IndexDb, sessionId: string, length: number): boolean
{
	const indexes = db
		.all<
		{
			messageIndex: number;
		}>(sql`
			SELECT message_index AS messageIndex FROM session_messages
			WHERE session_id = ${sessionId} AND message_index >= ${length}
			LIMIT ${BATCH_MESSAGES}
		`)
		.map((row) => row.messageIndex);
	if (indexes.length === 0) return false;
	markPartial(db, sessionId);
	deleteMessages(db, sessionId, indexes);
	return true;
}

/**
 * Makes a session's stored messages equal `messages`, writing only the rows that differ, so re-indexing a grown
 * transcript tokenizes only its new messages. With `resumeAt`, the stored rows are known to be exactly the messages
 * before it (`hasExactlyMessageRows`), so the rest are inserted without looking. Each batch is one short transaction
 * followed by a yield: writing a 370 MB transcript's messages in one transaction blocked the event loop for seconds.
 *
 * The last batch is left to the returned function, for the caller to run in the same loop turn as the rest of the
 * session's rows. Once any earlier batch wrote, the session is marked partial until then and readers skip it. The
 * mark is stored, so it also outlives a crash part way. Callers must not overlap for one session.
 */
export async function writeSessionMessages(
	db: IndexDb,
	sessionId: string,
	messages: readonly IndexedMessage[],
	resumeAt: number | null,
): Promise<() => void>
{
	/** Stores `batch`, returning whether that wrote anything. */
	const store = (transaction: IndexDb, batch: IndexedMessage[]): boolean =>
	{
		const changed = resumeAt === null ? changedMessages(transaction, sessionId, batch) : batch;
		if (changed.length === 0) return false;
		if (resumeAt === null)
		{
			deleteMessages(
				transaction,
				sessionId,
				changed.map((message) => message.messageIndex),
			);
		}
		insertMessages(transaction, sessionId, changed);
		return true;
	};

	let offset = resumeAt ?? 0;
	for (let end = batchEnd(messages, offset); end < messages.length; end = batchEnd(messages, offset))
	{
		const batch = messages.slice(offset, end);
		db.transaction((transaction) =>
		{
			if (store(transaction, batch)) markPartial(transaction, sessionId);
		});
		offset = end;
		await yieldToEventLoop();
	}
	if (resumeAt === null)
	{
		while (db.transaction((transaction) => deleteTailBatch(transaction, sessionId, messages.length)))
		{
			await yieldToEventLoop();
		}
	}

	return () =>
	{
		db.transaction((transaction) =>
		{
			store(transaction, messages.slice(offset));
			// A resumed write that fitted in this batch started from complete rows, so it has nothing to clean up.
			if (offset === resumeAt) return;
			// Search rows no message row accounts for: nothing above would have replaced them.
			transaction.run(
				sql`DELETE FROM message_content WHERE session_id = ${sessionId} AND message_index >= ${messages.length}`,
			);
			clearPartial(transaction, sessionId);
		});
	};
}
