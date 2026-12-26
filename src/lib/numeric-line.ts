/** ASCII, extended Arabic-Indic and fullwidth digits. Arabic-Indic digits (U+0660-0669) don't count, as upstream. */
const DIGIT = String.raw`0-9\u06F0-\u06F9\uFF10-\uFF19`;
const HYPHEN = String.raw`\-\u2010-\u2012`;
const SIGN = String.raw`+\u2212${HYPHEN}`;
const PERCENT = String.raw`%\u066A\u2030`;
/** The Arabic decimal and thousands separators. */
const ARABIC_SEPARATOR = String.raw`\u066B\u066C`;
const CURRENCY = String.raw`$\u20AC\u00A3\u00A5\u20AA\u20B9`;

const HAS_DIGIT = new RegExp(`[${DIGIT}]`);
/** Number characters only, the last one closing a number: a digit, a percent sign, `)` or `#`. */
const NUMBER_TEXT = new RegExp(
	`^[\\s${DIGIT}${SIGN}${PERCENT}${ARABIC_SEPARATOR}${CURRENCY}.,:/()#*]*[${DIGIT}${PERCENT})#]\\s*$`,
);

/** Any of these makes a line of number characters something other than one number. */
const NOT_ONE_NUMBER: readonly RegExp[] = [
	// A `#rrggbb` colour of digits alone.
	/(?<![0-9])#[0-9]{6}(?![0-9])/,
	// An operator with space on both sides.
	new RegExp(`\\s[${SIGN}*/:]\\s`),
	// A comma-separated list.
	/,\s/,
	// Columns: a tab, or three or more spaces and tabs, between two values.
	/\S(?:\t|[ \t]{3,})\S/,
	// A bullet, heading or ordered-list marker.
	new RegExp(`^\\s*(?:[${SIGN}*]|#{1,6})\\s`),
	new RegExp(`^\\s*[${DIGIT}]{1,3}[.)${HYPHEN}](?:\\s|$)`),
];

const ARABIC_SIGN = new RegExp(`[\\u066A${ARABIC_SEPARATOR}]`);
/** One optionally signed number: the only line an Arabic percent sign or separator may be in. */
const SIGNED_NUMBER = new RegExp(`^\\s*[${SIGN}]?[${DIGIT}${ARABIC_SEPARATOR}]*[${DIGIT}][${PERCENT}]?\\s*$`);

/** Upstream's `DT` (shared-41) without its formula path: the whole line is one number, phone, amount, date or percentage. */
export function isNumericLine(line: string): boolean
{
	if (!NUMBER_TEXT.test(line) || !HAS_DIGIT.test(line)) return false;
	if (NOT_ONE_NUMBER.some((pattern) => pattern.test(line))) return false;
	return !ARABIC_SIGN.test(line) || SIGNED_NUMBER.test(line);
}

interface LineSegment
{
	text: string;
	numeric: boolean;
}

/** Upstream's `Jf` (shared-41): each numeric line, trimmed, as its own segment, with all the text between them kept. */
export function splitNumericLines(text: string): LineSegment[]
{
	const segments: LineSegment[] = [];
	let between = "";
	const flush = () =>
	{
		if (between !== "")
			segments.push(
				{
					text: between,
					numeric: false,
				},
			);
	};
	for (const [index, line] of text.split("\n").entries())
	{
		if (index > 0) between += "\n";
		if (!isNumericLine(line))
		{
			between += line;
			continue;
		}
		const number = line.trim();
		const start = line.indexOf(number);
		between += line.slice(0, start);
		flush();
		segments.push(
			{
				text: number,
				numeric: true,
			},
		);
		between = line.slice(start + number.length);
	}
	flush();
	return segments;
}
