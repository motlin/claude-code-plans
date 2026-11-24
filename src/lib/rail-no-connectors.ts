import {useEffect, useState} from "react";

import {createCappedStorageMap} from "./capped-storage-map";
import {useFirstWindow} from "./use-hold-nonzero";

/** Upstream `gP`'s key: each session's last known connector count, and whether it was none. */
export const RAIL_NO_CONNECTORS_KEY = "epitaxy.railNoConnectors.v1";

/** Upstream's org-wide fallback is `last:<org uuid>`; the local app has no organisation, as upstream's undefined org. */
const RAIL_NO_CONNECTORS_LAST_KEY = "last:";

export interface RailNoConnectorsEntry
{
	none: boolean;
	count?: number;
	at: number;
}

const memory = createCappedStorageMap<RailNoConnectorsEntry>(
	{
		key: RAIL_NO_CONNECTORS_KEY,
		cap: 200,
		valid: (value): value is RailNoConnectorsEntry =>
			typeof value === "object" &&
			value !== null &&
			"none" in value &&
			typeof value.none === "boolean" &&
			(!("count" in value) || value.count === undefined || typeof value.count === "number"),
	},
);

/** Upstream `_P`: records a known count; a zero count only once the list is trusted. */
function writeIfKnown(key: string, count: number | null, trusted: boolean): void
{
	if (count === null) return;
	const none = count === 0;
	if (none && !trusted) return;
	memory.write(
		key,
		{
			none,
			count,
		},
	);
}

/**
 * Upstream `RG`: the session's remembered entry (or, unseen, the last session's).
 * Read once at mount so the rail can skip the Connectors loading card or reserve
 * rows for it; every known count updates both the session's entry and the `last:` one.
 */
export function useRememberedConnectors(
	sessionId: string,
	count: number | null,
	trusted: boolean,
): RailNoConnectorsEntry | undefined
{
	const [remembered] = useState(() => memory.read(sessionId) ?? memory.read(RAIL_NO_CONNECTORS_LAST_KEY));
	useEffect(() =>
	{
		writeIfKnown(sessionId, count, trusted);
	}, [sessionId, count, trusted]);
	useEffect(() =>
	{
		writeIfKnown(RAIL_NO_CONNECTORS_LAST_KEY, count, trusted);
	}, [count, trusted]);
	return remembered;
}

/** Upstream `ZG`: how long the reserved rows outlast a list that landed after loading. */
const SPARE_ROOM_HOLD_MS = 3000;

/**
 * Upstream `$G`: the connector count the card reserves rows for. The remembered count
 * while the list loads and for 3s after a list that was loading lands, else 0. Upstream
 * reserves only for desktop-local sessions it can read; every local session is one.
 */
export function useConnectorsRoom(count: number | null, rememberedCount: number): number
{
	const [wasLoading, setWasLoading] = useState(count === null);
	if (count === null && !wasLoading) setWasLoading(true);
	const justLanded = useFirstWindow(wasLoading && count !== null, SPARE_ROOM_HOLD_MS);
	return count === null || justLanded ? rememberedCount : 0;
}
