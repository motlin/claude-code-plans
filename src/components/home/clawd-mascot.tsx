import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from "react";
import {type ClawdScene, paintClawdFrame, playClawdScene} from "../../lib/clawd-scene";
import {useReducedMotion} from "../../lib/reduced-motion";
import {DOZE_AFTER_MS, loadClawdScene, SCENES, type SceneName, SNOOZE_LOOP_MS} from "./clawd/scenes";

/** One 250-unit pixel per cell on an 11x7 grid, nudged down to fill upstream's 2750x1850 viewBox. */
const BODY =
	"M250 350h2250v1000H250zM0 850h250v250H0zM2500 850h250v250h-250zM500 1350h250v500H500zM1000 1350h250v500h-250zM1500 1350h250v500h-250zM2000 1350h250v500h-250z";
const EYES = "M750 600h250v250H750zM1750 600h250v250h-250z";

/** Upstream's `sA`: the 80px box Clawd and its scenes share, its art resting on the composer card's top edge. */
const CLAWD_BOX = "absolute right-[-13px] bottom-[calc(var(--cds-ring-outer,0px)-144px/11)] h-[80px] w-[80px]";

function subscribeFocus(onChange: () => void): () => void
{
	window.addEventListener("focus", onChange);
	window.addEventListener("blur", onChange);
	return () =>
	{
		window.removeEventListener("focus", onChange);
		window.removeEventListener("blur", onChange);
	};
}

/** Upstream's `an2`: whether this window has focus. */
function useWindowFocused(): boolean
{
	return useSyncExternalStore(
		subscribeFocus,
		() => document.hasFocus(),
		() => false,
	);
}

interface ShownScene
{
	name: SceneName;
	scene: ClawdScene;
	/** Upstream's `b`: the snooze loop has run its two minutes and finishes on its last frame. */
	stopped: boolean;
}

const PRESS_LISTENER: AddEventListenerOptions =
{
	capture: true,
	passive: true,
};

/**
 * Upstream's resident Clawd idle cycle (`qnP`): while motion is allowed and the window has focus, a minute with no
 * press or key loads the Snooze scene (lying down, eyes shut, breathing, a "zz" whose z's appear in turn). The first
 * press or key while asleep plays Stretching, after which the awake art returns. A blur drops any scene but the
 * snooze, which stays (paused) until the window is focused again.
 */
function useRestingScene():
{
	shown: ShownScene | undefined;
	loop: boolean;
	onComplete: () => void;
}
{
	const motion = !useReducedMotion();
	const focused = useWindowFocused();
	const [scene, setScene] = useState<ShownScene>();
	const wanted = useRef<SceneName | null>(null);
	const shown = motion && (focused || scene?.name === "snooze") ? scene : undefined;
	const snoozing = shown?.name === "snooze";

	const play = useCallback((name: SceneName) =>
	{
		wanted.current = name;
		loadClawdScene(name).then(
			(loaded) =>
			{
				if (wanted.current === name)
					setScene(
						{
							name,
							scene: loaded,
							stopped: false,
						},
					);
			},
			() =>
			{
				if (wanted.current === name) setScene(undefined);
			},
		);
	}, []);

	useEffect(() =>
	{
		if (scene !== undefined && shown === undefined)
		{
			wanted.current = null;
			setScene(undefined);
		}
	}, [scene, shown]);

	useEffect(() =>
	{
		if (!motion) return undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const forgetSnooze = () =>
		{
			if (wanted.current === "snooze") wanted.current = null;
		};
		const arm = () =>
		{
			clearTimeout(timer);
			if (!focused) return;
			timer = snoozing
				? setTimeout(() =>
					{
						setScene(
							(current) =>
								current &&
								{
									...current,
									stopped: true,
								},
						);
					}, SNOOZE_LOOP_MS)
				: setTimeout(() =>
					{
						play("snooze");
						void loadClawdScene("stretch");
					}, DOZE_AFTER_MS);
		};
		const wake = () =>
		{
			if (snoozing) play("stretch");
			else
			{
				forgetSnooze();
				arm();
			}
		};
		arm();
		window.addEventListener("pointerdown", wake, PRESS_LISTENER);
		window.addEventListener("keydown", wake, PRESS_LISTENER);
		return () =>
		{
			forgetSnooze();
			clearTimeout(timer);
			window.removeEventListener("pointerdown", wake, PRESS_LISTENER);
			window.removeEventListener("keydown", wake, PRESS_LISTENER);
		};
	}, [motion, focused, snoozing, play]);

	const onComplete = useCallback(() =>
	{
		// Upstream's `anh`: a finished snooze holds its last frame; a finished stretch hands back to the awake art.
		setScene((current) => (current?.name === "snooze" ? current : undefined));
	}, []);

	return {
		shown,
		loop: snoozing && focused && !shown.stopped,
		onComplete,
	};
}

/** Upstream's `jnL`: paints a scene's frames onto a device-pixel canvas filling the Clawd box. */
function ClawdSceneCanvas({
	scene,
	loopFromFrame,
	shiftX,
	loop,
	onComplete,
}: {
	scene: ClawdScene;
	loopFromFrame: number;
	shiftX: number;
	loop: boolean;
	onComplete: () => void;
})
{
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const loopRef = useRef(loop);
	const onCompleteRef = useRef(onComplete);
	const playerRef = useRef<ReturnType<typeof playClawdScene>>(null);
	loopRef.current = loop;
	onCompleteRef.current = onComplete;

	useEffect(() =>
	{
		const canvas = canvasRef.current;
		const view = canvas?.ownerDocument.defaultView;
		const context = canvas?.getContext("2d");
		if (!canvas || !view || !context) return undefined;
		canvas.width = Math.round(canvas.clientWidth * view.devicePixelRatio);
		canvas.height = Math.round(canvas.clientHeight * view.devicePixelRatio);
		const player = playClawdScene(
			view,
			scene,
			loopFromFrame,
			() => loopRef.current,
			(frame) =>
			{
				paintClawdFrame(context, scene, frame, shiftX);
			},
			() =>
			{
				onCompleteRef.current();
			},
		);
		playerRef.current = player;
		return () =>
		{
			player.stop();
			playerRef.current = null;
		};
	}, [scene, loopFromFrame, shiftX]);

	useEffect(() =>
	{
		if (loop) playerRef.current?.restart();
	}, [loop]);

	return <canvas ref={canvasRef} aria-hidden="true" className={CLAWD_BOX} />;
}

/**
 * Upstream's resident page Clawd (`data-page-clawd="resident"`): a zero-height strip inset 16px each side right above
 * the home composer, whose pixel-art crab sits on the composer card's top edge at its right end. Only its painted
 * pixels take clicks, and a click plays a short hop (skipped under reduced motion). Left idle it dozes off on a
 * canvas (see useRestingScene), with the awake art kept in place but invisible.
 */
export function ClawdMascot()
{
	const [hopping, setHopping] = useState(false);
	const {shown, loop, onComplete} = useRestingScene();

	return (
		<div
			data-testid="start-card-clawd"
			data-page-clawd="resident"
			className="pointer-events-none relative h-0 mx-4"
			style={
			{
				zIndex: 2,
			}}
		>
			<button
				type="button"
				tabIndex={-1}
				aria-hidden="true"
				data-clawd-mascot
				data-hopping={hopping ? "" : undefined}
				onClick={() =>
				{
					setHopping(true);
				}}
				onAnimationEnd={() =>
				{
					setHopping(false);
				}}
				className={`clawd-mascot pointer-events-none ${CLAWD_BOX} -scale-x-100 cursor-default border-0 bg-transparent p-0 outline-none [&_path]:pointer-events-auto ${
					shown ? "invisible" : ""
				}`}
			>
				{/* Upstream's art is 49x33 inside the 80px hit box: insets top 34, bottom 13 and (before the
				    mirror) left 22, right 9, so it rests on the card's top edge 9px in from its right. */}
				<svg
					viewBox="0 0 2750 1850"
					width="49"
					height="33"
					shapeRendering="crispEdges"
					className="absolute top-[34px] left-[22px]"
				>
					<path d={BODY} fill="#d97757" />
					<path d={EYES} fill="#141413" />
				</svg>
			</button>
			{shown && (
				<ClawdSceneCanvas
					scene={shown.scene}
					loopFromFrame={SCENES[shown.name].loopFromFrame}
					shiftX={SCENES[shown.name].shiftX}
					loop={loop}
					onComplete={onComplete}
				/>
			)}
		</div>
	);
}
