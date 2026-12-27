import {createFileRoute} from "@tanstack/react-router";
import {ownRepositoryPr, readOriginGitHubUrl, readOriginRepoName} from "../../lib/session-own-pr";
import {withMethodNotAllowed} from "../../lib/api/method-not-allowed";
import {SessionDetailResponse} from "../../lib/api/sessions";
import {secondaryAiTitle} from "../../lib/ai-title";

export const Route = createFileRoute("/api/sessions/$id")(
	{
		server:
		{
			handlers: withMethodNotAllowed(
				{
					GET: async ({
						params,
						request,
					}: {
						params:
						{
							id: string;
						};
						request: Request;
					}) =>
					{
						const {getDb} = await import("../../lib/db");
						const
						{
							getPlanFilenameForSession,
							getSessionForks,
							getSessionPrLink,
							getSessionProjectPath,
							getSessionMeta,
							getTaskCountsForProject,
							getSubagentById,
							isSessionArchived,
						} = await import("../../lib/db/queries");
						const {sessions, metadata} = await import("../../lib/db/schema");
						const {canonicalSessionRouteId, sessionBridgeMetadataKey, sessionRemoteControlColumn} =
							await import("../../lib/db/bridge-session-index");
						const {displayedSessionTitle, shownGeneratedTitle} =
							await import("../../lib/session-title-generator");
						const {sessionDisplayTitle} = await import("../../lib/session-stand-in-title");
						const {indexFile, isCurrentlyIndexing} = await import("../../lib/db/indexer");
						const {eq, sql} = await import("drizzle-orm");
						const {getSummary} = await import("../../lib/summaries");
						const {getCurrentSessionMessageIndex, getSessionViewedState} =
							await import("../../lib/db/viewed-state");
						const {readSession, resolveSessionFilePath} = await import("../../lib/sessions");
						const {readSessionProvenance} = await import("../../lib/session-provenance");
						const {servedSessionLiveness} = await import("../../lib/session-served-liveness");
						const {readConfig} = await import("../../lib/config");
						const {homedir} = await import("node:os");
						const {join} = await import("node:path");

						const homeRoot = homedir();
						const imageRoots = readConfig()?.image_roots ?? [];
						const PROJECTS_DIR = join(homeRoot, ".claude", "projects");

						const {id} = params;
						const {index, summaries} = getDb();

						// Capture the indexing state with the DB snapshot, before Git/provenance awaits.
						const indexing = isCurrentlyIndexing();
						const selectSessionRow = () =>
							index
								.select(
									{
										title: sessions.title,
										customTitle: sessions.customTitle,
										aiTitle: sessions.aiTitle,
										remoteControl: sessionRemoteControlColumn,
										projectId: sessions.projectId,
										mtimeMs: sessions.mtimeMs,
										filePath: sessions.filePath,
										canonicalRouteId: canonicalSessionRouteId,
										canonicalRoutePending: sql<number>`CASE WHEN ${indexing ? 1 : 0} THEN NOT EXISTS (
							SELECT 1 FROM ${metadata} WHERE ${metadata.key} = ${sessionBridgeMetadataKey(id)}
						) ELSE 0 END`,
									},
								)
								.from(sessions)
								.where(eq(sessions.id, id))
								.get();
						let sessionRow = selectSessionRow();

						// The first full index can take minutes: a transcript it has not reached yet is pending, not missing.
						if (!sessionRow && indexing && !getSubagentById(index, id))
						{
							const resolved = await resolveSessionFilePath(PROJECTS_DIR, id);
							if (resolved)
							{
								await indexFile(
									index,
									resolved.filePath,
									PROJECTS_DIR,
									join(homeRoot, ".claude", "plans"),
								);
								sessionRow = selectSessionRow();
							}
						}

						if (!sessionRow)
						{
							const subagent = getSubagentById(index, id);
							if (!subagent)
							{
								return Response.json(
									SessionDetailResponse.parse(null),
									{
										headers:
										{
											"Cache-Control": "private, max-age=0, must-revalidate",
										},
									},
								);
							}

							const parentSessionProjectPath = getSessionProjectPath(index, subagent.sessionId);
							const detail: NonNullable<ReturnType<typeof SessionDetailResponse.parse>> =
							{
								title: subagent.description ?? subagent.slug ?? id,
								projectName: subagent.projectId,
								projectId: subagent.projectId,
								homeRoot,
								imageRoots,
								archived: false,
								summary: null,
								projectPath: parentSessionProjectPath,
								gitBranch: null,
								cwd: null,
								gitSha: null,
								gitClean: null,
								messageCount: 0,
								pendingTaskCount: 0,
								viewedState: getSessionViewedState(index, id, -1),
								parentSessionId: subagent.sessionId,
								...(subagent.attributionAgent
									?
										{
											attributionAgent: subagent.attributionAgent,
										}
									: {}),
								...(subagent.model
									?
										{
											model: subagent.model,
										}
									: {}),
							};
							const parentRow = index
								.select(
									{
										mtimeMs: sessions.mtimeMs,
									},
								)
								.from(sessions)
								.where(eq(sessions.id, subagent.sessionId))
								.get();
							const parentLive = await servedSessionLiveness(subagent.sessionId, parentRow?.mtimeMs);
							if (parentLive !== undefined) detail.live = parentLive;
							return Response.json(
								SessionDetailResponse.parse(detail),
								{
									headers:
									{
										"Cache-Control": "private, max-age=0, must-revalidate",
									},
								},
							);
						}

						const projectPath = getSessionProjectPath(index, id);
						const sessionMeta = getSessionMeta(index, id);

						let pendingTaskCount = 0;
						if (sessionMeta)
						{
							const taskCounts = getTaskCountsForProject(index, sessionRow.projectId);
							pendingTaskCount = taskCounts.pending + taskCounts.inProgress;
						}

						// The provenance fold and git run side by side: either can take a while on a huge transcript or repo.
						const provenancePromise = readSessionProvenance(sessionRow.filePath);
						let gitSha: string | null = null;
						let gitClean: boolean | null = null;
						if (projectPath)
						{
							try
							{
								// Asynchronous, so a slow `git status` in a large repo never blocks other requests.
								const {trackedExecFile} = await import("../../lib/perf/tracked-process");
								const [sha, status] = await Promise.all([
									trackedExecFile(
										"git",
										["rev-parse", "--short", "HEAD"],
										{
											cwd: projectPath,
										},
									),
									trackedExecFile(
										"git",
										["status", "--porcelain"],
										{
											cwd: projectPath,
										},
									),
								]);
								gitSha = sha.trim();
								gitClean = status.trim().length === 0;
							}
							catch
							{
								// not a git repo or git not available
							}
						}

						const summary = getSummary(summaries, id);

						const titledSession =
						{
							id,
							...sessionRow,
							bridged: sessionRow.remoteControl === 1,
						};
						const detail: NonNullable<ReturnType<typeof SessionDetailResponse.parse>> =
						{
							...sessionDisplayTitle(displayedSessionTitle(titledSession), id, sessionMeta?.cwd),
							projectName: sessionMeta?.projectName ?? sessionRow.projectId,
							projectId: sessionRow.projectId,
							homeRoot,
							imageRoots,
							archived: isSessionArchived(index, id),
							summary,
							projectPath,
							gitBranch: sessionMeta?.gitBranch ?? null,
							cwd: sessionMeta?.cwd ?? null,
							gitSha,
							gitClean,
							messageCount: sessionMeta?.messageCount ?? 0,
							pendingTaskCount,
							viewedState: getSessionViewedState(index, id, getCurrentSessionMessageIndex(index, id)),
						};

						const {autoArchiveHoldLookup} = await import("../../lib/auto-archive-keep");
						const autoArchiveHold = autoArchiveHoldLookup(index)(id, sessionRow.mtimeMs);
						if (autoArchiveHold !== undefined) detail.autoArchiveHold = autoArchiveHold;

						// Beside a generated title the CLI's AI title is only an older name.
						const aiTitle =
							shownGeneratedTitle(titledSession) === null
								? secondaryAiTitle(detail.title, sessionRow.aiTitle)
								: null;
						if (aiTitle !== null) detail.aiTitle = aiTitle;
						if (sessionRow.canonicalRouteId !== null) detail.canonicalRouteId = sessionRow.canonicalRouteId;
						if (sessionRow.canonicalRoutePending === 1) detail.canonicalRoutePending = true;
						// A PR the session only touched in another repository is not the session's own.
						const linkedPr = getSessionPrLink(index, id);
						const pr =
							linkedPr === null
								? null
								: ownRepositoryPr(linkedPr, projectPath ? readOriginRepoName(projectPath) : null);
						if (pr !== null) detail.pr = pr;

						const {ghStatus, lookupPrStatusWithCheckRuns, recheckGh} =
							await import("../../lib/pr-status-service");
						// Opening the GitHub CLI popover asks again, so signing in or installing `gh` shows without a restart.
						if (new URL(request.url).searchParams.get("refreshGh") === "1") await recheckGh();
						const prStatus = lookupPrStatusWithCheckRuns(
							{
								projectId: sessionRow.projectId,
								prLink: pr ?? undefined,
								cwd: sessionMeta?.cwd ?? undefined,
								branch: sessionMeta?.gitBranch ?? undefined,
								mtimeMs: sessionRow.mtimeMs,
							},
						);
						if (prStatus !== null) detail.prStatus = prStatus;
						const currentGhStatus = ghStatus();
						if (currentGhStatus !== null) detail.ghStatus = currentGhStatus;
						const directory = sessionMeta?.cwd ?? projectPath;
						if (directory !== null && readOriginGitHubUrl(directory) !== null) detail.githubRemote = true;

						const forks = getSessionForks(index, id);
						if (forks.length > 0) detail.forks = forks;

						const planFilename = getPlanFilenameForSession(index, id);
						if (planFilename !== null) detail.planFilename = planFilename;

						// Only a session the index has not counted yet pays for the full message parse.
						if (detail.messageCount === 0)
							detail.messageCount = (await readSession(PROJECTS_DIR, id))?.messageCount ?? 0;
						Object.assign(detail, await provenancePromise);
						const live = await servedSessionLiveness(id, sessionRow.mtimeMs);
						if (live !== undefined) detail.live = live;

						return Response.json(
							SessionDetailResponse.parse(detail),
							{
								headers:
								{
									"Cache-Control": "private, max-age=0, must-revalidate",
								},
							},
						);
					},
				},
			),
		},
	},
);
