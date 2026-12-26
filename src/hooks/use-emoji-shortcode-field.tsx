import
{
	type ReactNode,
	type RefObject,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

import {emojiOptionId} from "../components/emoji-option-id";
import {DeferredEmojiSuggestionMenu} from "../components/emoji-suggestion-menu-entry";
import {type EmojiItem, emojiTableLoaded, loadEmoji, searchEmoji} from "../lib/emoji-search";
import {type EmojiMenuAnchor, type EmojiTrigger, openShortcode, shortcodeBeforeCaret} from "../lib/emoji-trigger";

/** Upstream `v`: a field narrower than this anchors the popup at its end edge. */
const NARROW_FIELD_WIDTH = 160;

const COMBOBOX_ATTRIBUTES = ["role", "aria-autocomplete", "aria-expanded", "aria-controls", "aria-activedescendant"];

interface EmojiPopup
{
	input: HTMLInputElement;
	query: string;
	items: readonly EmojiItem[];
	index: number;
	anchor: () => EmojiMenuAnchor;
}

/** Upstream `re`: the field's vertical centre at its start edge, or its end edge when it is narrow. */
function fieldAnchor(input: HTMLInputElement): EmojiMenuAnchor
{
	const box = input.getBoundingClientRect();
	const rtl = input.ownerDocument.documentElement.dir === "rtl";
	const x = rtl === box.width < NARROW_FIELD_WIDTH ? box.left : box.right;
	return {
		top: box.top + box.height / 2,
		left: x,
		right: x,
	};
}

/** Upstream `y`: whether `emoji` in place of the token stays within the field's `maxLength`. */
function fits(input: HTMLInputElement, token: EmojiTrigger, emoji: string): boolean
{
	return input.maxLength < 0 || input.value.length - (1 + token.query.length) + emoji.length <= input.maxLength;
}

/** Upstream `b`: the open token before a collapsed caret. */
function openToken(input: HTMLInputElement): EmojiTrigger | null
{
	const caret = input.selectionStart;
	return caret !== null && caret === input.selectionEnd ? openShortcode(input.value, caret) : null;
}

/** Upstream `_`: the person typed a `:`, rather than pasting or composing one. */
function typedColon(event: Event): boolean
{
	// By its fields: a pop-out window's events are not instances of this window's InputEvent.
	return (
		"inputType" in event &&
		event.inputType === "insertText" &&
		"data" in event &&
		event.data === ":" &&
		!("isComposing" in event && event.isComposing === true)
	);
}

/** Upstream `fc` applied to the field; returns whether a shortcode ended at the caret. */
function convertClosedShortcode(input: HTMLInputElement): boolean
{
	const caret = input.selectionStart;
	if (caret === null || caret !== input.selectionEnd) return false;
	const converted = shortcodeBeforeCaret(input.value, caret);
	if (converted === null) return false;
	input.value = converted.value;
	input.setSelectionRange(converted.caret, converted.caret);
	return true;
}

/**
 * claude.ai/code's `EmojiShortcodeFieldEnhancer` (cabdf1401) for a single-line name field: a closed `:name:` becomes
 * its emoji, and an open `:na` lists matches in a popup, returned for the caller to render. Its listeners sit on the
 * input itself, so the popup's keys run before React's handlers and never reach them. Call it from a component that
 * mounts and unmounts with the input. `onValueChange` hears the values this writes, which fire no change event.
 */
export function useEmojiShortcodeField(
	inputRef: RefObject<HTMLInputElement | null>,
	onValueChange: (value: string) => void,
): ReactNode
{
	const listboxId = useId();
	const [popup, setPopup] = useState<EmojiPopup | null>(null);
	const scan = useRef<
	{
		request: number;
		open: EmojiTrigger | null;
		/** Where the token that Escape closed starts. */
		dismissedAt: number | null;
		composing: boolean;
	}>(
		{
			request: 0,
			open: null,
			dismissedAt: null,
			composing: false,
		},
	);

	const close = () =>
	{
		scan.current.request += 1;
		scan.current.open = null;
		setPopup(null);
	};

	const rescan = (input: HTMLInputElement) =>
	{
		const state = scan.current;
		const token = state.composing ? null : openToken(input);
		// Leaving the token for elsewhere in the text keeps it dismissed while its `:` is still there.
		if (
			state.dismissedAt !== null &&
			token?.start !== state.dismissedAt &&
			(token !== null || input.value[state.dismissedAt] !== ":")
		)
			state.dismissedAt = null;
		if (token?.start === state.open?.start && token?.query === state.open?.query) return;
		state.open = token;
		state.request += 1;
		if (token === null || state.dismissedAt !== null)
		{
			setPopup(null);
			return;
		}
		const {request} = state;
		void searchEmoji(token.query).then((matches) =>
		{
			if (request !== scan.current.request || input.ownerDocument.activeElement !== input) return;
			const items = matches.filter((item) => fits(input, token, item.char));
			setPopup(
				items.length === 0
					? null
					:
						{
							input,
							query: token.query,
							items,
							index: 0,
							anchor: () => fieldAnchor(input),
						},
			);
		});
	};

	const accept = (input: HTMLInputElement, item: EmojiItem) =>
	{
		const token = openToken(input);
		close();
		if (token === null || !fits(input, token, item.char)) return;
		const caret = token.start + item.char.length;
		input.value =
			input.value.slice(0, token.start) + item.char + input.value.slice(token.start + 1 + token.query.length);
		input.setSelectionRange(caret, caret);
		onValueChange(input.value);
	};

	/** The first closed shortcode can beat the table, so convert it once the table is here, if nothing moved. */
	const convertOnceLoaded = (input: HTMLInputElement) =>
	{
		const {value, selectionStart} = input;
		const {request} = scan.current;
		void loadEmoji().then(
			() =>
			{
				if (
					request !== scan.current.request ||
					input.value !== value ||
					input.selectionStart !== selectionStart ||
					input.selectionEnd !== selectionStart ||
					input.ownerDocument.activeElement !== input ||
					!convertClosedShortcode(input)
				)
					return;
				onValueChange(input.value);
				rescan(input);
			},
			// Without the table the text stays as typed.
			() => undefined,
		);
	};

	const onInput = useEffectEvent((input: HTMLInputElement, event: Event) =>
	{
		const colon = typedColon(event);
		const converted = colon && convertClosedShortcode(input);
		if (converted) onValueChange(input.value);
		rescan(input);
		if (colon && !converted && !emojiTableLoaded()) convertOnceLoaded(input);
	});

	const onKeyDown = useEffectEvent((input: HTMLInputElement, event: KeyboardEvent) =>
	{
		if (popup === null || event.isComposing) return;
		const modified = event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
		if (event.key === "Escape")
		{
			const start = scan.current.open?.start ?? null;
			close();
			scan.current.dismissedAt = start;
		}
		else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !modified)
		{
			const move = event.key === "ArrowDown" ? 1 : -1;
			setPopup(
				{
					...popup,
					index: (popup.index + move + popup.items.length) % popup.items.length,
				},
			);
		}
		else if ((event.key === "Enter" || event.key === "Tab") && !modified)
		{
			// Rows for an earlier query are about to be replaced: swallow the key rather than insert one of them.
			const item = popup.items[popup.index];
			if (popup.query === scan.current.open?.query && item !== undefined) accept(input, item);
		}
		else return;
		event.preventDefault();
		event.stopPropagation();
	});

	const onCaret = useEffectEvent((input: HTMLInputElement) =>
	{
		if (input.ownerDocument.activeElement === input) rescan(input);
	});

	const onComposition = useEffectEvent((input: HTMLInputElement, composing: boolean) =>
	{
		scan.current.composing = composing;
		if (composing) close();
		else rescan(input);
	});

	const onBlur = useEffectEvent(close);

	useEffect(() =>
	{
		const input = inputRef.current;
		if (input === null) return undefined;
		const listeners = new AbortController();
		const {signal} = listeners;
		const caretMoved = () =>
		{
			onCaret(input);
		};
		input.addEventListener(
			"input",
			(event) =>
			{
				onInput(input, event);
			},
			{
				signal,
			},
		);
		input.addEventListener(
			"keydown",
			(event) =>
			{
				onKeyDown(input, event);
			},
			{
				signal,
			},
		);
		input.addEventListener(
			"compositionstart",
			() =>
			{
				onComposition(input, true);
			},
			{
				signal,
			},
		);
		input.addEventListener(
			"compositionend",
			() =>
			{
				onComposition(input, false);
			},
			{
				signal,
			},
		);
		input.addEventListener(
			"blur",
			() =>
			{
				onBlur();
			},
			{
				signal,
			},
		);
		for (const type of ["keyup", "mouseup"])
			input.addEventListener(
				type,
				caretMoved,
				{
					signal,
				},
			);
		input.ownerDocument.addEventListener(
			"selectionchange",
			caretMoved,
			{
				signal,
			},
		);
		caretMoved();
		return () =>
		{
			listeners.abort();
		};
	}, [inputRef]);

	const activeOption = popup === null ? null : emojiOptionId(listboxId, popup.index);
	useLayoutEffect(() =>
	{
		const input = inputRef.current;
		if (input === null) return undefined;
		input.setAttribute("role", "combobox");
		input.setAttribute("aria-autocomplete", "list");
		input.setAttribute("aria-expanded", String(activeOption !== null));
		if (activeOption !== null)
		{
			input.setAttribute("aria-controls", listboxId);
			input.setAttribute("aria-activedescendant", activeOption);
		}
		return () =>
		{
			for (const name of COMBOBOX_ATTRIBUTES) input.removeAttribute(name);
		};
	}, [inputRef, listboxId, activeOption]);

	if (popup === null) return null;
	return (
		<DeferredEmojiSuggestionMenu
			id={listboxId}
			items={popup.items}
			highlighted={popup.index}
			onHighlight={(index) =>
			{
				setPopup(
					{
						...popup,
						index,
					},
				);
			}}
			onAccept={(item) =>
			{
				accept(popup.input, item);
			}}
			field={popup.input}
			anchor={popup.anchor}
		/>
	);
}
