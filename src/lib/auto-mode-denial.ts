/** What the auto-mode classifier's refusal leaves on a tool call; upstream's `policyDenied` fields. */
export interface AutoModeDenial
{
	blocked: true;
	/** The classifier's stated reason, absent when it gave none or only a placeholder. */
	blockedReason?: string;
	/** The check gave no verdict at all (upstream `policyDenialNoVerdict`). */
	blockedNoVerdict?: "unanswered";
	/** A permission rule refused the call and the text only names it (`toolRefusal.only_names_call`). */
	blockedByRule?: true;
}

/**
 * The record's `toolRefusal`: the CLI's own fixed words around a refusal's cause. `lead` opens the text before
 * the classifier's reason; `advice` is the words for Claude alone after that reason, or how they open where they
 * run to the text's end; `only_names_call` says the text only names the denied call, with no rule or reason.
 */
export interface ToolRefusal
{
	lead?: string | undefined;
	advice?: string | undefined;
	only_names_call?: boolean | undefined;
}

const CLASSIFIER_DENIAL_PREFIX =
	"Permission for this action was denied by the Claude Code auto mode classifier. Reason: ";
const CLASSIFIER_DENIAL_TAIL = ". If you have other tasks";
const MAX_REASON_LENGTH = 1000;

/** Reasons the classifier writes when it has none to give (upstream `Fc`). */
const NO_REASON_PLACEHOLDERS: ReadonlySet<string> = new Set([
	"Blocked by classifier",
	"Blocked by fast classifier",
	"No reason provided",
	"The server-side auto mode classifier judged this action dangerous (it gave no explanation)",
]);

/**
 * The reason between the refusal's lead and its advice, as the record's `toolRefusal` spells them; without
 * one, upstream `Uc`/`zc`'s fixed classifier prefix and boilerplate tail. Normalized.
 */
function classifierReason(resultText: string, refusal: ToolRefusal | undefined): string | undefined
{
	const lead = refusal?.lead ?? CLASSIFIER_DENIAL_PREFIX;
	if (!resultText.startsWith(lead)) return undefined;
	const rest = resultText.slice(lead.length);
	const tail = refusal?.advice === undefined ? rest.indexOf(CLASSIFIER_DENIAL_TAIL) : rest.indexOf(refusal.advice);
	const reason = (tail === -1 ? rest : rest.slice(0, tail)).replace(/\s+/g, " ").trim();
	if (reason === "" || NO_REASON_PLACEHOLDERS.has(reason)) return undefined;
	if (reason.length <= MAX_REASON_LENGTH) return reason;
	return `${reason.slice(0, MAX_REASON_LENGTH).replace(/\s\S*$/, "")}…`;
}

/**
 * Upstream `Ll` + `qc`: an auto-mode classifier refusal (`automode-blocked`) or a
 * check that gave no verdict (`automode-unavailable` / `automode-parsing-error`)
 * settles the call "Blocked". Any other kind, notably `permission-rule`, is not one, unless its `toolRefusal`
 * says the text only names the call: the CLI marks that text as one a host showing the call blocked can drop.
 * Pass the full result text, not the truncated preview.
 */
export function autoModeDenial(
	kind: string | undefined,
	resultText: string,
	refusal?: ToolRefusal,
): AutoModeDenial | null
{
	if (kind === "automode-unavailable" || kind === "automode-parsing-error")
	{
		return {
			blocked: true,
			blockedNoVerdict: "unanswered",
		};
	}
	if (kind !== "automode-blocked")
	{
		return refusal?.only_names_call === true
			?
				{
					blocked: true,
					blockedByRule: true,
				}
			: null;
	}
	const reason = classifierReason(resultText, refusal);
	return reason === undefined
		?
			{
				blocked: true,
			}
		:
			{
				blocked: true,
				blockedReason: reason,
			};
}
