import {describe, expect, it} from "vite-plus/test";

import {mayLeave, registerUnsavedWork, withUnsavedWorkConfirmed} from "../src/lib/unsaved-session-work";

describe("withUnsavedWorkConfirmed", () =>
{
	it("asks each registered session in order, runs only when all agree, and lets them be left meanwhile", async () =>
	{
		const log: string[] = [];
		const answers =
		{
			s1: true,
			s2: false,
		};
		const removers = (["s1", "s2"] as const).map((sessionId) =>
			registerUnsavedWork(
				{
					sessionId,
					ask: async () =>
					{
						log.push(`ask ${sessionId}`);
						return Promise.resolve(answers[sessionId]);
					},
				},
			),
		);
		const leavable = () => ["s1", "s2", "s3"].filter((id) => mayLeave(id));
		const during = async (ids: readonly string[], fail = false) =>
		{
			log.length = 0;
			let finish: () => void = () => undefined;
			const settled = withUnsavedWorkConfirmed(ids, async () =>
			{
				log.push("run");
				await new Promise<void>((resolve) =>
				{
					finish = resolve;
				});
				if (fail) throw new Error("example failure");
			}).then(
				() => "resolved",
				(error: unknown) => String(error),
			);
			const atOnce = [...log];
			await new Promise((resolve) =>
			{
				setTimeout(resolve, 0);
			});
			const whileRunning = leavable();
			finish();
			return {
				atOnce,
				log: [...log],
				whileRunning,
				outcome: await settled,
				after: leavable(),
			};
		};

		const unregistered = await during(["s3"]);
		const declined = await during(["s1", "s3", "s2"]);
		answers.s2 = true;
		const agreed = await during(["s2", "s1"]);
		const failed = await during(["s1"], true);
		for (const remove of removers) remove();
		expect(
			{
				unregistered,
				declined,
				agreed,
				failed,
				removed: await during(["s1"]),
			},
		).toStrictEqual(
			{
				unregistered:
				{
					atOnce: ["run"],
					log: ["run"],
					whileRunning: ["s3"],
					outcome: "resolved",
					after: [],
				},
				declined:
				{
					atOnce: ["ask s1"],
					log: ["ask s1", "ask s2"],
					whileRunning: [],
					outcome: "resolved",
					after: [],
				},
				agreed:
				{
					atOnce: ["ask s2"],
					log: ["ask s2", "ask s1", "run"],
					whileRunning: ["s1", "s2"],
					outcome: "resolved",
					after: [],
				},
				failed:
				{
					atOnce: ["ask s1"],
					log: ["ask s1", "run"],
					whileRunning: ["s1"],
					outcome: "Error: example failure",
					after: [],
				},
				removed:
				{
					atOnce: ["run"],
					log: ["run"],
					whileRunning: ["s1"],
					outcome: "resolved",
					after: [],
				},
			},
		);
	});
});
