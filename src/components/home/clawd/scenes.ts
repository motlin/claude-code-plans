import {type ClawdScene, decodeClawdScene} from "../../../lib/clawd-scene";

/** Upstream's `cn` scene table (cloud ride omitted: it follows a cloud session launch). */
export const SCENES =
{
	snooze:
	{
		load: async () => import("./snooze.json"),
		loopFromFrame: 10,
		shiftX: 78,
	},
	stretch:
	{
		load: async () => import("./stretch.json"),
		loopFromFrame: 0,
		shiftX: 68,
	},
} as const;

export type SceneName = keyof typeof SCENES;

/** Upstream's idle timings: doze off after a focused idle minute; stop the snooze loop two minutes later. */
export const DOZE_AFTER_MS = 60_000;
export const SNOOZE_LOOP_MS = 120_000;

const loadedScenes = new Map<SceneName, Promise<ClawdScene>>();

/** Load and decode a scene once; later calls share the same promise. */
export async function loadClawdScene(name: SceneName): Promise<ClawdScene>
{
	let scene = loadedScenes.get(name);
	if (scene === undefined)
	{
		scene = SCENES[name].load().then((module) => decodeClawdScene(module.default));
		loadedScenes.set(name, scene);
	}
	return scene;
}
