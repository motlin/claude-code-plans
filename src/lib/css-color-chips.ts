/*
 * 🎨 Finds the color literals in CSS source, for the swatches drawn before them. Ported from upstream chunk c584e1aea.
 * Regex-based on purpose: it covers SCSS, Less and half-typed source, which a strict CSS parser rejects.
 */

export interface CssColorHit
{
	/** Zero-based offset of the literal in its line. */
	column: number;
	/** The literal's leading word: the whole hex or name, or a function's name. */
	word: string;
	/** One color, or two when a variable has two values (such as light and dark). */
	colors: string[];
}

/** `CSS.supports`, passed in because jsdom has none. */
type CssSupports = (property: string, value: string) => boolean;

const MAX_SOURCE_LENGTH = 200_000;
const MAX_LINE_LENGTH = 1000;
const MAX_VARIABLE_COLORS = 2;

const NAMED_COLORS = new Set(
	(
		"aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood " +
		"cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod " +
		"darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon " +
		"darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray " +
		"dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green " +
		"greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon " +
		"lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon " +
		"lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen " +
		"magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue " +
		"mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy " +
		"oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip " +
		"peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown " +
		"seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal " +
		"thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
	).split(" "),
);

const HEX_COLOR = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
const ENDS_WITH_COLOR_FUNCTION = /(?<![-\w])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)$/i;
const COLOR_FUNCTION_KEYWORD =
	/^(?:in|from|none|alpha|hue|shorter|longer|increasing|decreasing|[rgbhslwcaxyz]|srgb|srgb-linear|display-p3|a98-rgb|prophoto-rgb|rec2020|xyz|xyz-d50|xyz-d65|hsl|hwb|lab|lch|oklab|oklch|transparent)$/i;
/** Identifiers that are not a function name, unit, hex digit or percentage. */
const IDENTIFIER = /(?<![-\w.#%])[a-z][-\w]*(?![-\w(])/gi;

/** Block comments, strings, unquoted `url(...)`, line comments and `#{}`/`@{}` interpolations. */
const OPAQUE =
	/\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|(?<![-\w])url\(\s*[^\s"')][^)]*|\/\/[^\n]*|[#@]\{[^{}\n]*\}/gi;
const DECLARATION = /(?<=^|[{};])\s*([-\w$@]+)\s*:([^{};]*)(?=[;}])/gi;
/** Properties whose identifiers are names, not colors. */
const NAME_PROPERTY =
	/^(?:--|[$@]|-\w+-)?(?:font|src|content|animation|transition|will-change|grid|counter|container|view-transition)/i;
/** A hex word, or an identifier with optional arguments nested one level deep. */
const CANDIDATE =
	/(?<![-\w])#[\da-f]+(?![-\w])|(?<![-\w$@#.%])[a-z][-\w]*(?![-\w]|\s*:)(?:\((?:[^(){};]|\([^(){};]*\))*\))?/gi;
const LEADING_WORD = /^#?[-\w]+/;
const VAR_REFERENCE = /^var\(\s*(--[-\w]+)\s*(?:,(?:[^()]|\([^()]*\))*)?\)$/i;

function isNamedColor(word: string): boolean
{
	return NAMED_COLORS.has(word.toLowerCase());
}

function isColor(literal: string, supports: CssSupports): boolean
{
	if (HEX_COLOR.test(literal) || isNamedColor(literal))
	{
		return true;
	}
	const beforeParentheses = literal.split("(").slice(0, -1);
	const identifiers = literal.match(IDENTIFIER) ?? [];
	return (
		beforeParentheses.length > 0 &&
		beforeParentheses.every((text) => ENDS_WITH_COLOR_FUNCTION.test(text)) &&
		identifiers.every((word) => COLOR_FUNCTION_KEYWORD.test(word) || isNamedColor(word)) &&
		supports("color", literal)
	);
}

/** Replaces everything that cannot hold a color with spaces, so offsets still match the source. */
function blankOpaque(source: string): string
{
	return source
		.replace(OPAQUE, (text) => text.replace(/[^\n]/g, " "))
		.split("\n")
		.map((line) => (line.length > MAX_LINE_LENGTH ? "" : line))
		.join("\n");
}

function referencedVariable(value: string): string | undefined
{
	return VAR_REFERENCE.exec(value)?.[1];
}

/** The distinct values each property or variable is declared with. */
function collectDeclaredValues(text: string): Map<string, Set<string>>
{
	const declared = new Map<string, Set<string>>();
	for (const [, name = "", rawValue = ""] of text.matchAll(DECLARATION))
	{
		const value = rawValue
			.replace(/!important\s*$/i, "")
			.replace(/\s+/g, " ")
			.trim();
		declared.set(name, (declared.get(name) ?? new Set()).add(value));
	}
	return declared;
}

/** Resolves `var()` chains: a variable resolves once all of its values do, to at most two distinct colors. */
function resolveVariables(text: string, supports: CssSupports): Map<string, string[]>
{
	const declared = collectDeclaredValues(text);
	const resolved = new Map<string, string[]>();
	const dependents = new Map<string, string[]>();
	// The loop appends to the queue: resolving a variable revisits the ones that wait for it.
	const queue = [...declared.keys()];
	for (const [index, name] of queue.entries())
	{
		const values = [...(declared.get(name) ?? [])];
		if (values.length > MAX_VARIABLE_COLORS || resolved.has(name))
		{
			continue;
		}
		const colorsByValue = values.map((value) => colorsOf(value, resolved, supports));
		const distinct = new Map(colorsByValue.flat().map((color) => [color.toLowerCase(), color]));
		if (colorsByValue.every((colors) => colors.length > 0) && distinct.size <= MAX_VARIABLE_COLORS)
		{
			resolved.set(name, [...distinct.values()]);
			queue.push(...(dependents.get(name) ?? []));
		}
		else if (index < declared.size)
		{
			for (const reference of values.map(referencedVariable))
			{
				if (reference !== undefined)
				{
					const names = dependents.get(reference) ?? [];
					names.push(name);
					dependents.set(reference, names);
				}
			}
		}
	}
	return resolved;
}

function colorsOf(value: string, variables: ReadonlyMap<string, string[]>, supports: CssSupports): string[]
{
	const reference = referencedVariable(value);
	if (reference !== undefined)
	{
		return variables.get(reference) ?? [];
	}
	return isColor(value, supports) ? [value] : [];
}

/** Maps each one-based line number to the color literals in its declaration values. */
export function scanCssColors(lines: readonly string[], supports: CssSupports): Map<number, CssColorHit[]>
{
	const source = lines.join("\n");
	const hits = new Map<number, CssColorHit[]>();
	if (source.length > MAX_SOURCE_LENGTH)
	{
		return hits;
	}

	const text = blankOpaque(source);
	const variables = resolveVariables(text, supports);
	let line = 1;
	let lineStart = 0;
	for (const declaration of text.matchAll(DECLARATION))
	{
		const [matched, property = "", value = ""] = declaration;
		const valueStart = declaration.index + matched.length - value.length;
		const takesNames = NAME_PROPERTY.test(property);
		CANDIDATE.lastIndex = 0;
		for (let candidate = CANDIDATE.exec(value); candidate !== null; candidate = CANDIDATE.exec(value))
		{
			const [literal] = candidate;
			const word = LEADING_WORD.exec(literal)?.[0] ?? "";
			const colors =
				takesNames && isNamedColor(word) ? [] : colorsOf(literal.replace(/\s+/g, " "), variables, supports);
			if (colors.length === 0)
			{
				// Not a color itself, but its arguments may be: `linear-gradient(red, blue)`.
				CANDIDATE.lastIndex = candidate.index + word.length;
				continue;
			}
			const offset = valueStart + candidate.index;
			for (
				let next = text.indexOf("\n", lineStart);
				next !== -1 && next < offset;
				next = text.indexOf("\n", lineStart)
			)
			{
				line += 1;
				lineStart = next + 1;
			}
			hits.set(line, [
				...(hits.get(line) ?? []),
				{
					column: offset - lineStart,
					word,
					colors,
				},
			]);
		}
	}
	return hits;
}
