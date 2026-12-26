import {type ReactNode, useState} from "react";

const SEND_FACE_CLASS = "col-start-1 row-start-1 flex cursor-default items-center justify-end";
/** Upstream's incoming send-cell face (`Kd`): fades in after the outgoing one has started to leave. */
const SEND_FACE_ENTER_CLASS = "motion-safe:animate-[cds-fade-in_0.12s_ease-out_0.08s_backwards]";
/** Upstream's outgoing send-cell face (`qd`): fades out over 80ms, then turns invisible and unmounts. */
const SEND_FACE_EXIT_CLASS =
	"pointer-events-none invisible opacity-0 [transition:visibility_0s_linear_80ms] motion-safe:[transition:opacity_80ms_ease-out,visibility_0s_linear_80ms]";

/** `nested` is upstream's nested-session Stop, keyed apart from the own Stop so a swap between them crossfades. */
type SendFace = "stop" | "nested" | "send";

/** The send cell's Stop and Send laid over each other, so that a swap between them fades. */
export function SendCrossfade({
	face,
	stop,
	nested,
	send,
}: {
	face: SendFace;
	stop: ReactNode;
	nested?: ReactNode;
	send: ReactNode;
})
{
	const [current, setCurrent] = useState<SendFace>(face);
	const [leaving, setLeaving] = useState<SendFace | null>(null);
	const [flipped, setFlipped] = useState(false);
	if (current !== face)
	{
		setCurrent(face);
		setLeaving(current);
		setFlipped(true);
	}
	function renderFace(name: SendFace, children: ReactNode)
	{
		if (name === face)
		{
			return (
				<div
					key={name}
					data-send-face
					className={flipped ? `${SEND_FACE_CLASS} ${SEND_FACE_ENTER_CLASS}` : SEND_FACE_CLASS}
				>
					{children}
				</div>
			);
		}
		if (name !== leaving) return null;
		return (
			<div
				key={name}
				data-send-face
				inert
				aria-hidden="true"
				className={`${SEND_FACE_CLASS} ${SEND_FACE_EXIT_CLASS}`}
				onTransitionEnd={(event) =>
				{
					if (event.target === event.currentTarget && event.propertyName === "visibility") setLeaving(null);
				}}
			>
				{children}
			</div>
		);
	}
	return (
		<div className="grid items-center justify-items-end">
			{renderFace("stop", stop)}
			{renderFace("nested", nested)}
			{renderFace("send", send)}
		</div>
	);
}
