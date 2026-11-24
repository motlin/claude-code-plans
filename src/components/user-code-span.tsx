import {lazy, Suspense, useContext} from "react";

import {parseFileRefText} from "../lib/file-refs";
import {findSecrets, maskSecrets} from "../lib/secret-mask";
import {TypedCloakedText} from "./cloaked-text";
import {FileRefsContext} from "./file-refs-context";
import {PlainUserCode} from "./plain-user-code";
import {USER_CODE_CLASS} from "./user-code-classes";

const LinkedUserCode = lazy(async () =>
	import("./linked-user-code").then((module) => (
	{
		default: module.LinkedUserCode,
	})),
);

/**
 * Upstream `U` (c8a6d9da5): a user-row code span, isolated left-to-right. A
 * path-shaped span inside a file-refs provider becomes the shared transcript
 * file link drawn as an underlined code chip; a nonInteractive (pending) row,
 * or a span naming no file, stays plain code. A span holding a secret is never
 * a link: its chip cloaks each secret behind a reveal button (live 2026-11-23),
 * or shows it masked in a nonInteractive row.
 */
export function UserCodeSpan({text, nonInteractive = false}: {text: string; nonInteractive?: boolean})
{
	const context = useContext(FileRefsContext);
	if (findSecrets(text).length > 0)
	{
		if (nonInteractive) return <PlainUserCode text={maskSecrets(text)} />;
		return (
			<bdi dir="ltr">
				<code className={USER_CODE_CLASS}>
					<TypedCloakedText text={text} />
				</code>
			</bdi>
		);
	}
	if (nonInteractive || context === null || parseFileRefText(text) === null) return <PlainUserCode text={text} />;
	return (
		<Suspense fallback={<PlainUserCode text={text} />}>
			<LinkedUserCode text={text} />
		</Suspense>
	);
}
