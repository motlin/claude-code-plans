import {createRequire} from "node:module";
import {Worker} from "node:worker_threads";

const IDLE = 0;
const CHECKPOINTING = 1;
const CLOSED = 2;

// Plain source rather than a module: the server build bundles no worker entry points. better-sqlite3 stays external in
// that build, so its resolved path is all the worker needs.
const WORKER_SOURCE = `
const {statSync} = require("node:fs");
const {workerData} = require("node:worker_threads");
const Database = require(workerData.databaseModule);
const state = new Int32Array(workerData.state);
const checkpointedAt = new Map();

function checkpoint(path) {
	const modifiedAt = statSync(path + "-wal").mtimeMs;
	if (checkpointedAt.get(path) === modifiedAt) return;
	const sqlite = new Database(path, {fileMustExist: true});
	try {
		sqlite.pragma("wal_checkpoint(PASSIVE)");
	} finally {
		sqlite.close();
	}
	checkpointedAt.set(path, modifiedAt);
}

setInterval(() => {
	if (Atomics.compareExchange(state, 0, ${IDLE}, ${CHECKPOINTING}) !== ${IDLE}) return;
	try {
		workerData.paths.forEach(checkpoint);
	} finally {
		Atomics.store(state, 0, ${IDLE});
		Atomics.notify(state, 0);
	}
}, workerData.intervalMs);
`;

interface WalCheckpointer
{
	/**
	 * Stops checkpointing, first waiting for a checkpoint under way. Call it before closing the databases: whichever
	 * connection closes last locks the whole file, which must not be the worker's.
	 */
	close(): void;
}

/**
 * Checkpoints WAL databases from a worker thread. A checkpoint waits for the disk twice (fsync of the WAL, then of the
 * database), and SQLite runs it inside whichever commit fills the WAL. While other processes wrote heavily, that one
 * commit blocked the server for up to 10 s with 50 ms of CPU. A PASSIVE checkpoint takes no lock a reader or writer
 * waits for, so the server's connection keeps committing meanwhile. A commit can still wait for a saturated disk to
 * take its own writes, but for far less.
 *
 * Every `intervalMs` it checkpoints the databases whose WAL changed. Each file must be open in WAL mode for as long
 * as the checkpointer runs.
 */
export function startWalCheckpointer(paths: readonly string[], intervalMs: number): WalCheckpointer
{
	const state = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
	const worker = new Worker(
		WORKER_SOURCE,
		{
			eval: true,
			workerData:
			{
				databaseModule: createRequire(import.meta.url).resolve("better-sqlite3"),
				state: state.buffer,
				paths,
				intervalMs,
			},
		},
	);
	worker.unref();
	// The server's connection still checkpoints a WAL that grows past its own limit, so it can go on without the worker.
	worker.on("error", (error) =>
	{
		console.error("WAL checkpoint worker failed:", error);
	});
	return {
		close()
		{
			while (Atomics.compareExchange(state, 0, IDLE, CLOSED) === CHECKPOINTING)
			{
				Atomics.wait(state, 0, CHECKPOINTING);
			}
			void worker.terminate();
		},
	};
}
