/**
 * Upstream's artifact frame pool (`ca350eb85`): an artifact's iframe outlives the page that showed it. Leaving parks
 * the element in an off-screen inert pen at its last size, and showing the same source again moves it back, so the page
 * keeps its scroll, form values and script state. Only `moveBefore` moves a frame without reloading it; in a browser
 * without it nothing is kept.
 */

const PEN_ATTRIBUTE = "data-persistent-frame-pen";
const PEN_STYLE =
	"position:fixed;top:0;left:-10000px;width:0;height:0;overflow:hidden;visibility:hidden;contain:strict";
/** Upstream's bundle defaults (`c211c0758`). */
const PARKED_FRAME_LIMIT = 2;
const PARKED_FRAME_LIFETIME_MS = 300_000;

export interface FrameSource
{
	/** Names one version of the source: a frame is shown again only for the same key. */
	key: string;
	src: string;
	title: string;
}

interface ParkedFrame
{
	key: string;
	src: string;
	frame: HTMLIFrameElement;
	expiry: ReturnType<typeof setTimeout>;
}

export class ArtifactFramePool
{
	private readonly shown = new Map<
		Element,
		{
			source: FrameSource;
			frame: HTMLIFrameElement;
		}
	>();
	/** Oldest first. */
	private parked: ParkedFrame[] = [];
	private penElement: HTMLDivElement | null = null;

	/** Shows the source in `slot`, in its parked frame when there is one, and drops parked older versions of it. */
	hold(slot: Element, source: FrameSource): HTMLIFrameElement
	{
		const kept = this.parked.find(({key}) => key === source.key);
		for (const entry of this.parked.filter(({src}) => src === source.src))
		{
			if (entry === kept) this.unpark(entry);
			else this.drop(entry);
		}
		const frame = kept?.frame ?? createFrame(slot.ownerDocument, source.src);
		frame.title = source.title;
		if (kept === undefined)
		{
			slot.append(frame);
		}
		else
		{
			slot.moveBefore(frame, null);
			frame.style.width = "";
			frame.style.height = "";
		}
		this.shown.set(
			slot,
			{
				source,
				frame,
			},
		);
		return frame;
	}

	/** Parks the slot's frame. Call it while the slot is still in the document, which `moveBefore` needs. */
	release(slot: Element): void
	{
		const held = this.shown.get(slot);
		if (held === undefined) throw new Error("No artifact frame is held in this slot");
		this.shown.delete(slot);
		const {source, frame} = held;
		if (!("moveBefore" in slot))
		{
			frame.remove();
			return;
		}

		const {offsetWidth, offsetHeight} = frame;
		frame.blur();
		this.pen(slot.ownerDocument).moveBefore(frame, null);
		frame.style.width = `${offsetWidth}px`;
		frame.style.height = `${offsetHeight}px`;
		const entry: ParkedFrame =
		{
			key: source.key,
			src: source.src,
			frame,
			expiry: setTimeout(() =>
			{
				this.drop(entry);
			}, PARKED_FRAME_LIFETIME_MS),
		};
		this.parked.push(entry);
		for (const oldest of this.parked.slice(0, -PARKED_FRAME_LIMIT)) this.drop(oldest);
	}

	private unpark(entry: ParkedFrame): void
	{
		clearTimeout(entry.expiry);
		this.parked = this.parked.filter((other) => other !== entry);
	}

	private drop(entry: ParkedFrame): void
	{
		this.unpark(entry);
		entry.frame.remove();
	}

	private pen(document: Document): HTMLDivElement
	{
		if (this.penElement !== null) return this.penElement;
		const pen = document.createElement("div");
		pen.setAttribute(PEN_ATTRIBUTE, "laid-out");
		pen.setAttribute("inert", "");
		pen.setAttribute("style", PEN_STYLE);
		document.body.append(pen);
		// A frame that takes the keyboard blurs the window and becomes the active element.
		document.defaultView?.addEventListener("blur", () =>
		{
			this.dropFocused(document);
		});
		this.penElement = pen;
		return pen;
	}

	/** A parked frame's script can still focus itself, and would then swallow the person's typing. */
	private dropFocused(document: Document): void
	{
		const entry = this.parked.find(({frame}) => frame === document.activeElement);
		if (entry === undefined) return;
		entry.frame.blur();
		this.drop(entry);
	}
}

export const artifactFramePool = new ArtifactFramePool();

/** Scripts only, never `allow-same-origin`: the page gets an opaque origin and cannot reach this app. */
function createFrame(document: Document, src: string): HTMLIFrameElement
{
	const frame = document.createElement("iframe");
	frame.setAttribute("sandbox", "allow-scripts");
	// No `h-full`: the slot's height comes from flex growth, so a percentage would not resolve and the frame would fall
	// back to 150px. The slot is a flex row, whose default stretch fills its height.
	frame.className = "w-full border-0 bg-white select-none";
	frame.src = src;
	return frame;
}
