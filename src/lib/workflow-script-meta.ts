/**
 * What a workflow script declares about itself, read from its source without running it. The CLI only launches a
 * script whose first statement is `export const meta = {…}` with a pure literal, so a static read finds it.
 */
import {parse, type Expression, type ObjectExpression, type Program, type SpreadElement} from "acorn";

function parseScript(source: string): Program | null
{
	try
	{
		return parse(
			source,
			{
				ecmaVersion: "latest",
				sourceType: "module",
				// The CLI runs the script as an async function's body, so it can end in a top-level `return`.
				allowReturnOutsideFunction: true,
			},
		);
	}
	catch (error)
	{
		if (error instanceof SyntaxError) return null;
		throw error;
	}
}

/** The first statement's `export const meta = {…}` object. */
function metaObject(program: Program): ObjectExpression | null
{
	const [first] = program.body;
	if (first?.type !== "ExportNamedDeclaration") return null;
	const {declaration} = first;
	if (declaration?.type !== "VariableDeclaration" || declaration.kind !== "const") return null;
	const [declarator] = declaration.declarations;
	if (declarator?.id.type !== "Identifier" || declarator.id.name !== "meta") return null;
	return declarator.init?.type === "ObjectExpression" ? declarator.init : null;
}

function propertyValue(object: ObjectExpression, name: string): Expression | null
{
	for (const property of object.properties)
	{
		if (property.type !== "Property" || property.computed) continue;
		const {key} = property;
		if ((key.type === "Identifier" && key.name === name) || (key.type === "Literal" && key.value === name))
		{
			return property.value;
		}
	}
	return null;
}

/** The value of a string literal or a template literal without expressions. */
function literalString(expression: Expression | null): string | null
{
	if (expression?.type === "Literal") return typeof expression.value === "string" ? expression.value : null;
	if (expression?.type !== "TemplateLiteral" || expression.expressions.length > 0) return null;
	return expression.quasis[0]?.value.cooked ?? null;
}

function phaseTitle(element: Expression | SpreadElement | null): string | null
{
	return element?.type === "ObjectExpression" ? literalString(propertyValue(element, "title")) : null;
}

/** The literal titles of the script's `meta.phases`, in order; none when it doesn't parse or declares none. */
export function scriptPhaseTitles(source: string): string[]
{
	const program = parseScript(source);
	const meta = program === null ? null : metaObject(program);
	const phases = meta === null ? null : propertyValue(meta, "phases");
	if (phases?.type !== "ArrayExpression") return [];
	return phases.elements.map(phaseTitle).filter((title) => title !== null);
}

/**
 * Each phase title's 1-based number while its run has no run JSON, as the CLI numbers them: the script's declared
 * phases, then the others in first-seen order.
 */
export function numberPhases(declaredTitles: readonly string[], seenTitles: readonly string[]): Map<string, number>
{
	return new Map([...new Set([...declaredTitles, ...seenTitles])].map((title, index) => [title, index + 1]));
}
