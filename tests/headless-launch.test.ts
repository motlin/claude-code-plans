import {describe, expect, it} from "vite-plus/test";

import {handleHeadlessLaunch, type HeadlessLaunchDependencies} from "../src/lib/headless/launch";
import type {HeadlessLaunch} from "../src/lib/headless/registry";

function dependencies(
	launches: HeadlessLaunch[],
	overrides: Partial<HeadlessLaunchDependencies> = {},
): HeadlessLaunchDependencies
{
	return {
		rejectRequest: () => null,
		writesEnabled: () => true,
		homeDir: () => "/Users/alice",
		isDirectory: async () => Promise.resolve(true),
		launch: (launch) =>
		{
			launches.push(launch);
			return {
				sessionId: "headless-session-alice",
			};
		},
		...overrides,
	};
}

function post(body: object): Request
{
	return new Request(
		"http://localhost/api/headless/launch",
		{
			method: "POST",
			body: JSON.stringify(body),
		},
	);
}

describe("handleHeadlessLaunch", () =>
{
	it("launches with the request's folder, prompt and flags and answers the new session id", async () =>
	{
		const launches: HeadlessLaunch[] = [];

		const response = await handleHeadlessLaunch(
			post(
				{
					cwd: "/fixture/alice-project",
					prompt: "Say pong",
					args: ["--model", "haiku"],
				},
			),
			dependencies(launches),
		);

		expect(
			{
				status: response.status,
				body: await response.json(),
				launches,
			},
		).toStrictEqual(
			{
				status: 200,
				body:
				{
					ok: true,
					sessionId: "headless-session-alice",
				},
				launches: [
					{
						cwd: "/fixture/alice-project",
						prompt: "Say pong",
						args: ["--model", "haiku"],
					},
				],
			},
		);
	});

	it("starts in the home directory without a folder", async () =>
	{
		const launches: HeadlessLaunch[] = [];

		await handleHeadlessLaunch(post({}), dependencies(launches));

		expect(launches).toStrictEqual([
			{
				cwd: "/Users/alice",
			},
		]);
	});

	it.each([
		{
			name: "while Live terminal input is off",
			body:
			{
				prompt: "Say pong",
			},
			overrides:
			{
				writesEnabled: () => false,
			},
			status: 403,
			answer:
			{
				error: "Live terminal input is off",
			},
		},
		{
			name: "when the requested folder does not exist",
			body:
			{
				cwd: "/fixture/missing",
			},
			overrides:
			{
				isDirectory: async (path: string) => Promise.resolve(path !== "/fixture/missing"),
			},
			status: 400,
			answer:
			{
				error: "Folder does not exist: /fixture/missing",
				code: "folder-not-found",
			},
		},
	])("refuses $name and launches nothing", async ({body, overrides, status, answer}) =>
	{
		const launches: HeadlessLaunch[] = [];

		const response = await handleHeadlessLaunch(post(body), dependencies(launches, overrides));

		expect(
			{
				status: response.status,
				body: await response.json(),
				launches,
			},
		).toStrictEqual(
			{
				status,
				body: answer,
				launches: [],
			},
		);
	});
});
