import {z} from "zod";

import {type PaneKind, PaneKindSchema} from "./pane-layout";

/** Whether the message box over an expanded pane is tucked away, per pane kind (upstream `epitaxy-box-hidden:<kind>`). */
const BOX_HIDDEN_STORAGE_KEY = "ccb.boxHidden.v1";

const BoxHiddenSchema = z.partialRecord(PaneKindSchema, z.boolean());

export type BoxHidden = z.infer<typeof BoxHiddenSchema>;

/** Upstream's `kt`: the kinds whose box starts tucked. Its other kinds have no local pane. */
const TUCKED_BY_DEFAULT: ReadonlySet<PaneKind> = new Set<PaneKind>(["terminal"]);

export function isBoxHidden(stored: BoxHidden, kind: PaneKind): boolean
{
	return stored[kind] ?? TUCKED_BY_DEFAULT.has(kind);
}

export function loadBoxHidden(): BoxHidden
{
	try
	{
		const raw = window.localStorage.getItem(BOX_HIDDEN_STORAGE_KEY);
		if (raw === null) return {};
		const parsed = BoxHiddenSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : {};
	}
	catch
	{
		return {};
	}
}

/** Stores one kind's choice beside the others, and returns them all. */
export function saveBoxHidden(kind: PaneKind, hidden: boolean): BoxHidden
{
	const next: BoxHidden =
	{
		...loadBoxHidden(),
		[kind]: hidden,
	};
	try
	{
		window.localStorage.setItem(BOX_HIDDEN_STORAGE_KEY, JSON.stringify(next));
	}
	catch
	{
		// localStorage can be denied even when window exists; the choice then lasts while the box floats.
	}
	return next;
}
