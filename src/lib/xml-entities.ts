/**
 * Decodes the three entities the CLI escapes in XML-tagged transcript text,
 * as upstream's `N` does: `&lt;`, then `&gt;`, then `&amp;` last, so
 * `&amp;gt;` becomes `&gt;`, not `>`.
 */
export function decodeXmlEntities(text: string): string
{
	return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

/** The tags the CLI puts around the message about output it saved to a file, whose text it doesn't escape. */
export const PERSISTED_TAGS_RE = /^<persisted-output>\n([\s\S]*?\n)<\/persisted-output>/;
