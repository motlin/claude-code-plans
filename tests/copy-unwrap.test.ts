// @vitest-environment jsdom

import {afterEach, describe, expect, it} from "vite-plus/test";
import {handleCopyUnwrap} from "../src/lib/copy-unwrap";

afterEach(() =>
{
	document.body.innerHTML = "";
	document.getSelection()?.removeAllRanges();
});

function copyOver(html: string):
{
	prevented: boolean;
	data: Record<string, string>;
}
{
	document.body.innerHTML = html;
	const range = document.createRange();
	range.selectNodeContents(document.body);
	const selection = document.getSelection();
	selection?.removeAllRanges();
	selection?.addRange(range);
	const data: Record<string, string> = {};
	let prevented = false;
	handleCopyUnwrap(
		document,
		{
			clipboardData:
			{
				setData: (type: string, value: string) =>
				{
					data[type] = value;
				},
			},
			preventDefault: () =>
			{
				prevented = true;
			},
		},
	);
	return {
		prevented,
		data,
	};
}

describe("copy unwrap", () =>
{
	it("leaves a cloak's reveal button out of copied HTML", () =>
	{
		expect(
			copyOver(
				`<p>key <span data-redacted-secret=""><span dir="ltr">ghp_AAAA••••</span><button type="button" data-copy-unwrap=""><svg></svg></button></span> end</p>`,
			),
		).toStrictEqual(
			{
				prevented: true,
				data:
				{
					"text/html": `<p>key <span data-redacted-secret=""><span dir="ltr">ghp_AAAA••••</span></span> end</p>`,
					"text/plain": "key ghp_AAAA•••• end",
				},
			},
		);
	});

	it("leaves a copy without unwrap elements to the browser", () =>
	{
		expect(copyOver(`<p>plain</p>`)).toStrictEqual(
			{
				prevented: false,
				data: {},
			},
		);
	});
});
