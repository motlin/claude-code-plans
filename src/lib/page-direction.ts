/** Upstream `p() === "rtl"`: the page's direction, read off the root element. */
export function pageIsRtl(): boolean
{
	return document.documentElement.dir === "rtl";
}

/** Upstream shared-l-p-m-w-971 `e0` and `A$`: a character of a right-to-left script, or a bidi control. */
const RTL_TEXT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}\p{Bidi_Control}]/u;

/** Upstream shared-l-p-m-w-971 `lC`: whether the text holds anything the bidi algorithm may draw right-to-left. */
export function hasRtlText(text: string): boolean
{
	return RTL_TEXT.test(text);
}
