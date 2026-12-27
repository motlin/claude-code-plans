import {BaseSequencer, type TestSpecification} from "vite-plus/test/node";

interface TimedFile
{
	project: string;
	durationMs: number;
}

/** Project names, the one with the slowest file first and otherwise in the order their files already run. */
export function projectsBySlowestFile(files: readonly TimedFile[]): string[]
{
	const slowest = new Map<string, number>();
	for (const {project, durationMs} of files) slowest.set(project, Math.max(slowest.get(project) ?? 0, durationMs));
	return [...slowest].toSorted(([, first], [, second]) => second - first).map(([project]) => project);
}

/**
 * Vitest runs the projects one after another by name, longest file first only within each, so the slowest file of all
 * (server-snapshot, which mostly waits on real servers) started a third of the way in and ran on alone at the end.
 * Start with the project that has the slowest file, by the last run's durations, so other files fill the workers
 * beside it. A project's files stay together, since only files of one project can share a worker.
 */
export class SlowestProjectFirstSequencer extends BaseSequencer
{
	override async sort(files: TestSpecification[]): Promise<TestSpecification[]>
	{
		// oxlint-disable-next-line unicorn/no-array-sort -- the sequencer's own sort(), which returns a new array
		const sorted = await super.sort(files);
		const projects = projectsBySlowestFile(
			sorted.map((file) => (
			{
				project: file.project.name,
				durationMs: this.ctx.cache.getTestSpecificationResult(file)?.duration ?? 0,
			})),
		);
		return projects.flatMap((project) => sorted.filter((file) => file.project.name === project));
	}
}
