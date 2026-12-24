import {type RegExpSearch, searchLines} from "./file-find-regexp";

self.addEventListener("message", (event: MessageEvent<RegExpSearch>) =>
{
	searchLines(event.data, (answer) =>
	{
		self.postMessage(
			answer,
			{
				transfer: [answer.matches.buffer],
			},
		);
	});
});
