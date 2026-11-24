import type {McpScope} from "../../lib/api/customize";

/** claude.ai connectors are managed in the cloud; their rows link here. */
export const CLAUDE_AI_CONNECTORS_URL = "https://claude.ai/customize/connectors/yours";

/** The host of an http/sse server URL, used for its favicon. */
export function connectorDomain(transport: string, urlOrCommand: string): string | null
{
	if (transport === "stdio") return null;
	try
	{
		return new URL(urlOrCommand).hostname || null;
	}
	catch
	{
		return null;
	}
}

export const SCOPE_LABEL =
{
	user: "User",
	local: "Local",
	project: "Project",
	plugin: "Plugin",
} as const satisfies Record<McpScope, string>;

/** Upstream Type column: "Local" for stdio servers, "Web" for http/sse. */
export function transportLabel(transport: string): "Local" | "Web"
{
	return transport === "stdio" ? "Local" : "Web";
}

/** The Google s2 favicon for `domain`, as upstream and the connector tiles show it. */
export function faviconUrl(domain: string): string
{
	return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
}

/**
 * Domains for Anthropic's directory connectors, whose icons upstream draws from the directory
 * (`iconType !== "favicon"`). ~/.claude names a claude.ai connector but holds no icon source, so the
 * local rows borrow the service's favicon. Unknown names (custom connectors) stay glyph-less.
 */
const DIRECTORY_CONNECTOR_DOMAINS: Readonly<Record<string, string>> =
{
	Gmail: "mail.google.com",
	"Google Calendar": "calendar.google.com",
	"Google Docs": "docs.google.com",
	"Google Drive": "drive.google.com",
	"Google Sheets": "sheets.google.com",
	"Google Slides": "slides.google.com",
};

/** The icon source of a claude.ai directory connector, or undefined for a custom one. */
export function directoryConnectorIconSrc(name: string): string | undefined
{
	const domain = DIRECTORY_CONNECTOR_DOMAINS[name];
	return domain === undefined ? undefined : faviconUrl(domain);
}
