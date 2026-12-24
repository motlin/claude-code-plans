/**
 * Upstream's floating message box state machine (`_t`, live 2026-12-20): what the box over an expanded pane shows.
 *
 * - `rests`: unfocused and empty, so it shrinks to the "Ask Claude" pill.
 * - `focus`: focus is inside the box, or in a menu the composer portals out of it.
 * - `holds`: focus left a draft or an attachment behind.
 * - `given`: a draft or an attachment arrived while focus was elsewhere.
 * - `card`: an approval or question card shows, whatever the focus.
 */
export type FloatingBoxPhase = "rests" | "focus" | "holds" | "given" | "card";

const CARD_SELECTOR = "[data-approval-card-root], .epitaxy-approval-card";
const EDITOR_SELECTOR = "textarea[data-tile-focus-target]";

function boxEditor(host: Element): HTMLTextAreaElement | null
{
	return host.querySelector<HTMLTextAreaElement>(EDITOR_SELECTOR);
}

/** jsdom lacks checkVisibility. */
function isVisible(element: Element): boolean
{
	return typeof element.checkVisibility !== "function" || element.checkVisibility();
}

/** A box without an editor, such as an archived session's note, has no pill to shrink to, so it holds too. */
function holdsContent(host: Element): boolean
{
	return boxEditor(host)?.value !== "" || host.querySelector("[data-cds-attachment]") !== null;
}

export class FloatingBoxState
{
	private resting: "focus" | "holds" | "given" | null = null;
	private held: boolean;
	private given = false;
	/** A pointer press is under way: leaving the box waits for its release, so nothing moves under the pointer. */
	private pressed = false;
	/** The last event React delivered to the box, including from menus portalled out of it. */
	private lastInside: Event | null = null;
	private readonly listeners = new AbortController();
	private readonly observer: MutationObserver;

	constructor(
		private readonly host: HTMLElement,
		private readonly onPhase: (phase: FloatingBoxPhase) => void,
	)
	{
		this.held = holdsContent(host);
		this.observer = new MutationObserver(this.update);
		this.observer.observe(
			host,
			{
				subtree: true,
				childList: true,
				attributeFilter: ["data-approval-card-root"],
			},
		);
		const doc = host.ownerDocument;
		const {signal} = this.listeners;
		const capture =
		{
			signal,
			capture: true,
		};
		host.addEventListener("input", this.update, capture);
		doc.addEventListener("pointerdown", this.press, capture);
		for (const release of ["pointerup", "pointercancel", "contextmenu"])
			doc.addEventListener(release, this.release, capture);
		for (const type of ["focusin", "pointerdown"])
			doc.addEventListener(
				type,
				this.leaveOnOutside,
				{
					signal,
				},
			);
		if (this.hasFocus()) this.resting = "focus";
		else this.settle();
		this.emit();
	}

	dispose(): void
	{
		this.listeners.abort();
		this.observer.disconnect();
	}

	/** React's capture handlers on the box run before the document's own listeners, and also hear its portalled menus. */
	pointerDown(event: Event): void
	{
		this.lastInside = event;
	}

	focus(event: Event): void
	{
		this.lastInside = event;
		this.resting = "focus";
		this.emit();
	}

	/** A click anywhere on the pill but its Stop button opens the box. */
	click(event: Event): void
	{
		this.lastInside = event;
		const {target} = event;
		if (this.phase() !== "rests" || !(target instanceof Element) || !this.host.contains(target)) return;
		if (target.closest("button") !== null) return;
		this.focusEditor();
	}

	focusEditor(): void
	{
		boxEditor(this.host)?.focus(
			{
				preventScroll: true,
			},
		);
	}

	/** Once the reader works the box's tab, what arrived in the box no longer keeps it from tucking. */
	acknowledge(): void
	{
		this.given = false;
		this.leave();
	}

	/** Focus that goes nowhere leaves the box, unless a press inside the box dropped it. */
	blur(event: FocusEvent): void
	{
		if (event.relatedTarget !== null || this.lastInside?.type === "pointerdown") return;
		this.leave();
	}

	private hasFocus(): boolean
	{
		const doc = this.host.ownerDocument;
		return doc.hasFocus() && this.host.contains(doc.activeElement);
	}

	private phase(): FloatingBoxPhase
	{
		if ([...this.host.querySelectorAll(CARD_SELECTOR)].some(isVisible)) return "card";
		return this.resting ?? "rests";
	}

	private emit(): void
	{
		this.onPhase(this.phase());
	}

	private settle(): void
	{
		this.lastInside = null;
		if (this.pressed) return;
		this.resting = holdsContent(this.host) ? (this.given ? "given" : "holds") : null;
	}

	private leave(): void
	{
		this.settle();
		this.emit();
	}

	private readonly leaveOnOutside = (event: Event) =>
	{
		if (event !== this.lastInside) this.leave();
	};

	private readonly press = () =>
	{
		this.pressed = true;
	};

	private readonly release = () =>
	{
		this.pressed = false;
		this.update();
	};

	private readonly update = () =>
	{
		const holds = holdsContent(this.host);
		const focused = this.hasFocus();
		if (holds !== this.held) this.given = holds && !focused;
		this.held = holds;
		if (!this.pressed)
		{
			if (focused) this.resting = "focus";
			else if (this.lastInside === null) this.settle();
			else if (holds && this.resting !== "focus") this.resting = this.given ? "given" : "holds";
		}
		this.emit();
	};
}
