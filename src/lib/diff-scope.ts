/** Which changes the Changes pane shows. Git scopes read the session's checkout; the rest read its JSONL. */
export type SessionDiffScope =
	|
	  {
			kind: "branch";
	  }
	|
	  {
			kind: "uncommitted";
	  }
	|
	  {
			kind: "commit";
			sha: string;
	  }
	|
	  {
			kind: "session";
	  }
	|
	  {
			kind: "turn";
			uuid: string;
	  };

const COMMIT_SHA_PATTERN = /^[0-9a-f]{4,64}$/i;

/** Parse the `scope` query value; returns null for anything malformed. */
export function parseDiffScope(value: string): SessionDiffScope | null
{
	if (value === "branch" || value === "uncommitted" || value === "session")
		return {
			kind: value,
		};
	if (value.startsWith("commit:"))
	{
		const sha = value.slice("commit:".length);
		return COMMIT_SHA_PATTERN.test(sha)
			?
				{
					kind: "commit",
					sha,
				}
			: null;
	}
	if (value.startsWith("turn:"))
	{
		const uuid = value.slice("turn:".length);
		return uuid === ""
			? null
			:
				{
					kind: "turn",
					uuid,
				};
	}
	return null;
}

export function formatDiffScope(scope: SessionDiffScope): string
{
	switch (scope.kind)
	{
		case "commit":
			return `commit:${scope.sha}`;
		case "turn":
			return `turn:${scope.uuid}`;
		default:
			return scope.kind;
	}
}
