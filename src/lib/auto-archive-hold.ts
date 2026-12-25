import {z} from "zod";
import {assertNever} from "./assert-never";

const LosableWorkHoldSchema = z.discriminatedUnion("detail", [
	z.object(
		{
			reason: z.literal("losable_work"),
			detail: z.literal("background_task"),
			count: z.number(),
		},
	),
	z.object(
		{
			reason: z.literal("losable_work"),
			detail: z.literal("loop"),
		},
	),
	z.object(
		{
			reason: z.literal("losable_work"),
			detail: z.literal("live_pane"),
		},
	),
]);

/** Why a due session is kept, in upstream's `autoArchiveHold` vocabulary; `live_pane` is local-only. */
export const AutoArchiveHoldSchema = z.discriminatedUnion("reason", [
	z.object(
		{
			reason: z.literal("running"),
		},
	),
	z.object(
		{
			reason: z.literal("pinned"),
		},
	),
	LosableWorkHoldSchema,
	z.object(
		{
			reason: z.literal("live_children"),
			/** A nested session is pinned, so the wait doesn't end by itself. */
			detail: z.literal("pinned").exactOptional(),
		},
	),
	z.object(
		{
			reason: z.literal("on_screen"),
		},
	),
	z.object(
		{
			reason: z.literal("awaiting_input"),
		},
	),
]);

export type AutoArchiveHold = z.infer<typeof AutoArchiveHoldSchema>;

/** Upstream `So`: a hold that ends by itself, unlike a pin on the session or on one nested under it. */
export function isLosableHold(hold: AutoArchiveHold): boolean
{
	return hold.reason !== "pinned" && !(hold.reason === "live_children" && hold.detail === "pinned");
}

const LOSABLE_WORK_COPY =
{
	loop: "This session will be archived automatically when its scheduled loop ends.",
	live_pane: "This session still has live work, so it isn’t being archived automatically yet.",
} satisfies Record<Exclude<z.infer<typeof LosableWorkHoldSchema>["detail"], "background_task">, string>;

/** Upstream `$Se`/`eCe`'s sentences. Local keeps a waiting session with no one-day cap, so that one drops "for up to a day". */
export function autoArchiveHoldCopy(hold: AutoArchiveHold): string
{
	switch (hold.reason)
	{
		case "running":
			return "This session will be archived automatically when Claude finishes working.";
		case "pinned":
			return "This session is pinned, so it won’t be archived automatically.";
		case "losable_work":
			if (hold.detail !== "background_task") return LOSABLE_WORK_COPY[hold.detail];
			return hold.count === 1
				? "This session will be archived automatically when its background task finishes."
				: `This session will be archived automatically when its ${hold.count} background tasks finish.`;
		case "live_children":
			return hold.detail === "pinned"
				? "A nested session is pinned, so this session won’t be archived automatically."
				: "This session will be archived automatically once its nested sessions are archived.";
		case "on_screen":
			return "This session will be archived automatically after you leave it.";
		case "awaiting_input":
			return "Claude is waiting for your reply, so automatic archiving is paused.";
		default:
			return assertNever(hold);
	}
}
