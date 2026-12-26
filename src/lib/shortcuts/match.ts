import {objectKeys} from "../narrow";
import {viewOf} from "../view-of";
import {type Binding, getShortcut, type ShortcutDefinition, type ShortcutId, type ShortcutModifier} from "./registry";

type ShortcutKeyEvent = Pick<
	KeyboardEvent,
	"key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "getModifierState"
>;

const MODIFIER_FLAGS =
{
	cmd: "metaKey",
	ctrl: "ctrlKey",
	alt: "altKey",
	shift: "shiftKey",
} as const satisfies Record<ShortcutModifier, keyof ShortcutKeyEvent>;

const MODIFIERS: ShortcutModifier[] = objectKeys(MODIFIER_FLAGS);

export function isMacPlatform(): boolean
{
	return typeof navigator !== "undefined" && /mac|iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function isWindowsPlatform(): boolean
{
	return typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent);
}

/** Whether ⌘ (Ctrl off the Mac, but not AltGraph) is held without the other one. Upstream `a`, chunk c9ca6a1ab. */
export function holdsPlatformModifier(event: KeyboardEvent | MouseEvent): boolean
{
	return isMacPlatform()
		? event.metaKey && !event.ctrlKey
		: event.ctrlKey && !event.metaKey && !event.getModifierState("AltGraph");
}

const BRACKET_KEY_DIRECTION: Readonly<Record<string, 1 | -1>> =
{
	"]": 1,
	"}": 1,
	"[": -1,
	"{": -1,
};
const BRACKET_CODE_DIRECTION: Readonly<Record<string, 1 | -1>> =
{
	BracketRight: 1,
	BracketLeft: -1,
};
/** Keys upstream's `op` never reads as a bracket, even on the bracket keys' codes. */
const NOT_BRACKET_KEYS = new Set(["+", "-", "=", "_"]);

/** Upstream's `op`: the bracket direction of a key event, 0 when it is not one. */
function bracketDirection(event: Pick<KeyboardEvent, "key" | "code">): number
{
	const byKey = BRACKET_KEY_DIRECTION[event.key];
	if (byKey !== undefined) return byKey;
	if (NOT_BRACKET_KEYS.has(event.key)) return 0;
	return BRACKET_CODE_DIRECTION[event.code] ?? 0;
}

function keyMatches(event: ShortcutKeyEvent, binding: Binding): boolean
{
	if (binding.matchBy === "bracket")
	{
		const direction = bracketDirection(event);
		return direction !== 0 && direction === BRACKET_CODE_DIRECTION[binding.code ?? ""];
	}
	return binding.code === undefined ? event.key.toLowerCase() === binding.key : event.code === binding.code;
}

/** Code-first key match with strict modifier equality and an AltGraph guard. */
export function matchBinding(event: ShortcutKeyEvent, binding: Binding): boolean
{
	if (!keyMatches(event, binding)) return false;
	for (const modifier of MODIFIERS)
	{
		if (event[MODIFIER_FLAGS[modifier]] !== binding.modifiers.includes(modifier)) return false;
	}
	if (binding.modifiers.includes("ctrl") && binding.modifiers.includes("alt") && event.getModifierState("AltGraph"))
	{
		return false;
	}
	return true;
}

const NON_TEXT_INPUT_TYPES = new Set([
	"button",
	"submit",
	"reset",
	"checkbox",
	"radio",
	"file",
	"image",
	"color",
	"range",
]);

export function isEditableTarget(target: EventTarget | null): boolean
{
	const view = viewOf(target);
	if (!(target instanceof view.Element)) return false;
	if (target instanceof view.HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(target.type);
	if (target instanceof view.HTMLTextAreaElement || target instanceof view.HTMLSelectElement) return true;
	return target.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

/** Upstream's `pg`: a text field or contenteditable that holds text, whose editing keys stay with it. */
export function isFilledField(element: Element | null): boolean
{
	if (element === null) return false;
	if (element instanceof HTMLTextAreaElement) return element.value !== "";
	if (element instanceof HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(element.type) && element.value !== "";
	const host = element.closest('[contenteditable]:not([contenteditable="false"])');
	return host !== null && host.textContent.trim() !== "";
}

/**
 * Upstream's `Ov` keystroke sinks (canvas, `[role=application]`, `[ant-keystroke-sink]`), plus the local ghostty
 * terminal (`div[data-terminal][contenteditable][role=textbox]`), whose keys belong to it rather than to app shortcuts.
 */
const KEYSTROKE_SINK_SELECTOR = 'canvas, [role="application"], [ant-keystroke-sink], [data-terminal]';

/** Upstream's `UI`: the target is inside an element that takes raw keystrokes. */
export function isInKeystrokeSink(target: EventTarget | null): boolean
{
	return target instanceof Element && target.closest(KEYSTROKE_SINK_SELECTOR) !== null;
}

/** Upstream's `GP`: a region whose typed keys and pastes stay with it instead of routing to the composer. */
const OWNS_TYPING_SELECTOR = "[data-owns-typing-and-pastes]";

/** Upstream's `Vo`. */
export function ownsTyping(element: Element | null): boolean
{
	return element?.closest(OWNS_TYPING_SELECTOR) != null;
}

const BUTTONISH_INPUT_TYPES = new Set(["button", "submit", "reset", "checkbox", "radio"]);

const BUTTONISH_ROLES = new Set([
	"button",
	"checkbox",
	"radio",
	"switch",
	"menuitem",
	"menuitemcheckbox",
	"menuitemradio",
	"option",
]);

/** Upstream's `cP`: a control that Space presses, toggles or picks, so a typed Space stays with it. */
export function isButtonish(element: Element | null): boolean
{
	if (element === null) return false;
	const tag = element.tagName;
	if (tag === "BUTTON" || tag === "SUMMARY" || tag === "SELECT") return true;
	if (element instanceof viewOf(element).HTMLInputElement) return BUTTONISH_INPUT_TYPES.has(element.type);
	return BUTTONISH_ROLES.has(element.getAttribute("role") ?? "");
}

const MODAL_LAYER_SELECTOR = [
	'[role="menu"]',
	'[role="listbox"]',
	'[role="dialog"]',
	'[role="alertdialog"]',
	'[aria-modal="true"]',
	"[data-radix-popper-content-wrapper]",
	"[cmdk-root]",
].join(",");

/** Focus is inside a menu, listbox, dialog or popper, where app shortcuts yield. */
export function isInModalLayer(element: Element | null): boolean
{
	const layer = element?.closest(MODAL_LAYER_SELECTOR) ?? null;
	return layer !== null && layer.getAttribute("aria-modal") !== "false";
}

/** Upstream's `M1`: the element sits under `[inert]` or behind a modal it isn't inside. */
export function isUnderModal(element: Element): boolean
{
	if (element.closest("[inert]") !== null) return true;
	return [...element.ownerDocument.querySelectorAll('[aria-modal="true"]')].some((modal) => !modal.contains(element));
}

export function bindingsFor(id: ShortcutId, isMac: boolean, isWindows = false): Binding[]
{
	return platformBindings(getShortcut(id), isMac, isWindows);
}

/** Whether the event is one of the shortcut's bindings on the current platform. */
export function matchesShortcut(event: ShortcutKeyEvent, id: ShortcutId): boolean
{
	return bindingsFor(id, isMacPlatform()).some((binding) => matchBinding(event, binding));
}

/** The definition's bindings that apply on the current platform, in registry order. */
export function platformBindings(definition: ShortcutDefinition, isMac: boolean, isWindows = false): Binding[]
{
	const platforms = isMac ? ["mac"] : ["non-mac", isWindows ? "windows" : "linux"];
	return definition.bindings.filter((b) => b.platform === undefined || platforms.includes(b.platform));
}
