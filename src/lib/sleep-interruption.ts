import {z} from "zod";

/** The computer slept while Claude was working: epoch ms of the last moment it was known awake, and of its wake. */
export const SleepInterruptionSchema = z.object(
	{
		suspendedAt: z.number(),
		wakeAt: z.number(),
	},
);
export type SleepInterruption = z.infer<typeof SleepInterruptionSchema>;
