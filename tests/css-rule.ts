/** `text` with every regular-expression metacharacter escaped, so it matches literally. */
function escapeRegExp(text: string): string
{
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Where the rule opened by `selector` starts in `css`, searching from `from`: `selector` followed by whitespace and
 * its `{`, which the formatter puts on a line of its own. -1 when no such rule exists.
 */
export function ruleStart(css: string, selector: string, from = 0): number
{
	const pattern = new RegExp(`${escapeRegExp(selector)}\\s*\\{`, "g");
	pattern.lastIndex = from;
	return pattern.exec(css)?.index ?? -1;
}

/**
 * Where the `}` closing the first block opened at or after `from` sits in `css`. Braces inside comments, quoted
 * strings and nested blocks don't count, so a comment like `{primary,secondary}` can't cut a rule short. -1 when no
 * block opens after `from` or it never closes.
 */
export function blockEnd(css: string, from: number): number
{
	let depth = 0;
	for (let i = from; i < css.length; i++)
	{
		const char = css[i];
		if (char === "/" && css[i + 1] === "*")
		{
			const close = css.indexOf("*/", i + 2);
			if (close === -1) return -1;
			i = close + 1;
		}
		else if (char === '"' || char === "'")
		{
			let j = i + 1;
			while (j < css.length && css[j] !== char) j += css[j] === "\\" ? 2 : 1;
			i = j;
		}
		else if (char === "{") depth++;
		else if (char === "}" && depth > 0 && --depth === 0) return i;
	}
	return -1;
}

/** `css` with its comments removed, for comparing a sliced block's text without the stylesheet's prose. */
export function withoutComments(css: string): string
{
	return css.replaceAll(/\/\*.*?\*\//gs, "");
}
