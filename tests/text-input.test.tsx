// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {type ComponentProps, useState} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {CdsButton} from "../src/components/ui/button";
import {Field, TextInput} from "../src/components/ui/text-input";
import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";
import {compileAll} from "./helpers/tailwind-design-system";

afterEach(cleanup);

const SHELL = [
	"h-control",
	"ps-md",
	"rounded",
	"bg-fill-field",
	"shadow-field-ring",
	"field-fill",
	"data-[invalid]:shadow-field-invalid",
	"forced-colors:[&:not(:focus-visible)]:[outline:1px_solid_CanvasText]",
	"forced-colors:[&:not(:focus-visible)]:[outline-offset:-1px]",
	"forced-colors:data-[invalid]:[&:not(:focus-visible)]:[outline-width:2px]",
	"forced-colors:data-[invalid]:[&:not(:focus-visible)]:[outline-offset:-2px]",
	"font-sans",
	"text-body",
	"font-normal",
	"text-primary",
	"transition",
	"duration-fast",
];
const TAIL = [
	"inline-flex",
	"w-full",
	"min-w-0",
	"cursor-text",
	"items-center",
	"gap-[var(--cds-pad-sm,6px)]",
	"has-[:focus-visible]:shadow-focus",
	"data-[invalid]:has-[:focus-visible]:shadow-focus-danger",
	"has-[input:disabled]:opacity-disabled",
	"[&:hover:not(:focus-visible):not(:has(:focus-visible)):not([data-invalid]):not([data-disabled])]:shadow-field-hover",
	"field-fill-hover",
];
function noop()
{
}

/** Upstream's Clear overrides, `!important` because its own size and corner would otherwise win. */
const CLEAR_OVERRIDES = "!size-[var(--fhn)] !rounded-[calc(var(--fr)-(var(--fh)-var(--fhn))/2)]";

const NESTED_PE = "pe-[calc((var(--cds-h-control)-var(--cds-h-control-nested))/2)]";
const END_SLOT =
	"flex shrink-0 items-center gap-[var(--cds-pad-sm,6px)] text-secondary [--fh:var(--cds-h-control)] [--fr:var(--upstream-radius)] [--fhn:var(--cds-h-control-nested)] [&_[data-cds=Button]:not([data-cds-ghost]:not([data-cds-icon-only]))]:h-[var(--fhn)] [&_[data-cds=Button]:not([data-cds-ghost]:not([data-cds-icon-only]))]:rounded-[calc(var(--fr)-(var(--fh)-var(--fhn))/2)] [&_[data-cds=Button][data-cds-icon-only]]:w-[var(--fhn)]";
/** Pulls a solid or icon-only slotEnd button out over the wrapper's pe-md; never beside Clear, whose wrapper is already inset. */
const END_PULL =
	"has-[[data-cds=Button]:not([data-cds-ghost]:not([data-cds-icon-only]))]:me-[calc((var(--fh)-var(--fhn))/2-var(--cds-pad-md))]";

function Filter({
	initial = "",
	onClear = noop,
	onKeyDown,
}: {
	initial?: string;
	onClear?: () => void;
	onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
})
{
	const [value, setValue] = useState(initial);
	return (
		<TextInput
			aria-label="Filter files"
			value={value}
			onChange={(event) =>
			{
				setValue(event.target.value);
			}}
			{...(onKeyDown !== undefined &&
			{
				onKeyDown,
			})}
			slotStart={<span data-testid="start" />}
			clearable
			clearLabel="Clear filter"
			onClear={() =>
			{
				setValue("");
				onClear();
			}}
		/>
	);
}

describe("TextInput", () =>
{
	it("draws upstream's slot-form shell with pe-md and no Clear while empty", () =>
	{
		render(<Filter />);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Filter files",
			},
		);
		const shell = input.parentElement;
		expect(
			{
				cds: shell?.getAttribute("data-cds"),
				classes: shell?.className.split(" "),
				start: input.previousElementSibling?.className,
				input: input.className,
				type: input.getAttribute("type"),
				clear: screen.queryByRole("button"),
				endSlot: shell?.querySelector("[data-cds-end-slot]"),
			},
		).toStrictEqual(
			{
				cds: "TextInput",
				classes: [...SHELL, "pe-md", ...TAIL],
				start: "flex shrink-0 items-center text-secondary",
				input: "cds-input cds-reset min-w-0 flex-1 h-full bg-transparent border-0 p-0 outline-none focus-visible:outline-hidden text-body font-normal text-primary focus-visible:shadow-none placeholder:text-ink-muted w-full disabled:opacity-100",
				type: null,
				clear: null,
				endSlot: null,
			},
		);
	});

	it("shows a nested, untabbable Clear in the end slot once there is a value", () =>
	{
		render(<Filter initial="a" />);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Filter files",
			},
		);
		const clear = screen.getByRole(
			"button",
			{
				name: "Clear filter",
			},
		);
		expect(
			{
				shell: input.parentElement?.className.split(" "),
				endSlot: clear.parentElement?.className,
				endSlotAttr: clear.parentElement?.getAttribute("data-cds-end-slot"),
				clear:
				{
					tabIndex: clear.tabIndex,
					ghost: clear.getAttribute("data-cds-ghost"),
					iconOnly: clear.getAttribute("data-cds-icon-only"),
					size: clear.getAttribute("data-size"),
					anatomy: cdsButtonAnatomy(clear),
				},
			},
		).toStrictEqual(
			{
				shell: [...SHELL, NESTED_PE, ...TAIL],
				endSlot: END_SLOT,
				endSlotAttr: "",
				clear:
				{
					tabIndex: -1,
					ghost: "",
					iconOnly: "",
					size: "sm",
					anatomy: restingCdsButton("ghost", "", "sm", CLEAR_OVERRIDES, true),
				},
			},
		);
	});

	it("insets the end by the wrapper's pad beside Clear, and by the slot's pull without it, never both", async () =>
	{
		const classes = (props: Omit<ComponentProps<typeof TextInput>, "aria-label" | "onChange">) =>
		{
			const {unmount} = render(<TextInput aria-label="Search" onChange={noop} onClear={noop} {...props} />);
			const shell = screen.getByRole("textbox").parentElement;
			const read =
			{
				shell: shell?.className.split(" "),
				endSlot: shell?.querySelector("[data-cds-end-slot]")?.className,
			};
			unmount();
			return read;
		};
		const solid = <CdsButton variant="secondary">Go</CdsButton>;
		expect(
			{
				clearable: classes(
					{
						value: "a",
						clearable: true,
					},
				),
				clearableEmpty: classes(
					{
						value: "",
						clearable: true,
					},
				),
				solidSlotEnd: classes(
					{
						value: "a",
						slotEnd: solid,
					},
				),
				ghostTextSlotEnd: classes(
					{
						value: "a",
						slotEnd: <CdsButton variant="ghost">Go</CdsButton>,
					},
				),
				slotEndAndClear: classes(
					{
						value: "a",
						slotEnd: solid,
						clearable: true,
					},
				),
				declarations: Object.values(await compileAll([NESTED_PE, "pe-md", END_PULL])).map((css) =>
					css?.slice(css.indexOf("{")),
				),
			},
		).toStrictEqual(
			{
				clearable:
				{
					shell: [...SHELL, NESTED_PE, ...TAIL],
					endSlot: END_SLOT,
				},
				clearableEmpty:
				{
					shell: [...SHELL, "pe-md", ...TAIL],
					endSlot: undefined,
				},
				solidSlotEnd:
				{
					shell: [...SHELL, "pe-md", ...TAIL],
					endSlot: `${END_SLOT} ${END_PULL}`,
				},
				// The pull's :has() leaves a ghost text button at pe-md.
				ghostTextSlotEnd:
				{
					shell: [...SHELL, "pe-md", ...TAIL],
					endSlot: `${END_SLOT} ${END_PULL}`,
				},
				slotEndAndClear:
				{
					shell: [...SHELL, NESTED_PE, ...TAIL],
					endSlot: END_SLOT,
				},
				// Pad alone, or pad-md plus the pull: both leave (h-control - h-control-nested) / 2, 3px at comfortable.
				declarations: [
					"{ padding-inline-end: calc((var(--cds-h-control) - var(--cds-h-control-nested)) / 2); }",
					"{ padding-inline-end: var(--cds-pad-md); }",
					"{ margin-inline-end: calc((var(--fh) - var(--fhn)) / 2 - var(--cds-pad-md)); }",
				],
			},
		);
	});

	it("sizes Clear from the field, over the button's own size and corner, in the compiled CSS", async () =>
	{
		expect(await compileAll(CLEAR_OVERRIDES.split(" "))).toStrictEqual(
			{
				"!size-[var(--fhn)]": String.raw`.\!size-\[var\(--fhn\)\] { width: var(--fhn) !important; height: var(--fhn) !important; }`,
				"!rounded-[calc(var(--fr)-(var(--fh)-var(--fhn))/2)]": String.raw`.\!rounded-\[calc\(var\(--fr\)-\(var\(--fh\)-var\(--fhn\)\)\/2\)\] { border-radius: calc(var(--fr) - (var(--fh) - var(--fhn)) / 2) !important; }`,
			},
		);
	});

	it("keeps focus in the input: Clear's mousedown is prevented and its click clears and refocuses", () =>
	{
		const onClear = vi.fn<() => void>();
		render(<Filter initial="a" onClear={onClear} />);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Filter files",
			},
		);
		const clear = screen.getByRole(
			"button",
			{
				name: "Clear filter",
			},
		);
		const mouseDownAllowed = fireEvent.mouseDown(clear);
		fireEvent.click(clear);
		expect(
			{
				mouseDownAllowed,
				cleared: onClear.mock.calls.length,
				value: (input as HTMLInputElement).value,
				focused: document.activeElement === input,
				clear: screen.queryByRole("button"),
			},
		).toStrictEqual(
			{
				mouseDownAllowed: false,
				cleared: 1,
				value: "",
				focused: true,
				clear: null,
			},
		);
	});

	it("focuses the input on a mousedown anywhere on the shell", () =>
	{
		render(<Filter />);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Filter files",
			},
		);
		const allowed = fireEvent.mouseDown(screen.getByTestId("start"));
		expect(
			{
				allowed,
				focused: document.activeElement === input,
			},
		).toStrictEqual(
			{
				allowed: false,
				focused: true,
			},
		);
	});

	it("clears on Escape after the consumer's handler, and stops the key, unless the consumer prevented it", () =>
	{
		const onClear = vi.fn<() => void>();
		const parent = vi.fn<() => void>();
		const {unmount} = render(
			// oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- a bubbling spy
			<div onKeyDown={parent}>
				<Filter initial="a" onClear={onClear} />
			</div>,
		);
		const shifted = fireEvent.keyDown(
			screen.getByRole("textbox"),
			{
				key: "Escape",
				shiftKey: true,
			},
		);
		const afterShift = onClear.mock.calls.length;
		const notPrevented = fireEvent.keyDown(
			screen.getByRole("textbox"),
			{
				key: "Escape",
			},
		);
		const first =
		{
			shifted,
			afterShift,
			notPrevented,
			cleared: onClear.mock.calls.length,
			bubbled: parent.mock.calls.length,
		};
		unmount();

		const prevented = vi.fn<() => void>();
		render(
			<Filter
				initial="a"
				onClear={prevented}
				onKeyDown={(event) =>
				{
					event.preventDefault();
				}}
			/>,
		);
		fireEvent.keyDown(
			screen.getByRole("textbox"),
			{
				key: "Escape",
			},
		);
		expect(
			{
				first,
				consumerPrevented: prevented.mock.calls.length,
			},
		).toStrictEqual(
			{
				// Shift+Escape is not a clear; the shift keydown still bubbles to the parent.
				first:
				{
					shifted: true,
					afterShift: 0,
					notPrevented: false,
					cleared: 1,
					bubbled: 1,
				},
				consumerPrevented: 0,
			},
		);
	});

	it("keeps a Clear that is always offered, tabbable while there is nothing to clear", () =>
	{
		render(
			<TextInput
				aria-label="Search"
				value=""
				onChange={() =>
				{
				}}
				clearable="always"
				onClear={() =>
				{
				}}
			/>,
		);
		const clear = screen.getByRole(
			"button",
			{
				name: "Clear",
			},
		);
		expect(
			{
				tabIndex: clear.tabIndex,
				pe: screen.getByRole("textbox").parentElement?.className.split(" ").includes(NESTED_PE),
			},
		).toStrictEqual(
			{
				tabIndex: 0,
				pe: true,
			},
		);
	});

	it("drops w-full when the consumer sets a width, as upstream's class merge does", () =>
	{
		render(<TextInput aria-label="Search" slotStart={<span />} className="w-64" />);
		const classes = screen.getByRole("textbox").parentElement?.className.split(" ") ?? [];
		expect(
			{
				wFull: classes.includes("w-full"),
				last: classes.at(-1),
			},
		).toStrictEqual(
			{
				wFull: false,
				last: "w-64",
			},
		);
	});

	it("marks the shell, the input and the Field invalid inside an invalid Field", () =>
	{
		render(
			<Field invalid className="min-w-0 flex-1">
				<TextInput
					aria-label="Filter files"
					value="("
					onChange={() =>
					{
					}}
					slotStart={<span />}
				/>
			</Field>,
		);
		const input = screen.getByRole("textbox");
		const field = input.closest("[data-cds=Field]");
		expect(
			{
				field:
				{
					tag: field?.tagName,
					className: field?.className,
					invalid: field?.getAttribute("data-invalid"),
					filled: field?.getAttribute("data-filled"),
				},
				shell: input.parentElement?.getAttribute("data-invalid"),
				ariaInvalid: input.getAttribute("aria-invalid"),
			},
		).toStrictEqual(
			{
				field:
				{
					tag: "DIV",
					className: "flex flex-col gap-xs font-sans min-w-0 flex-1",
					invalid: "",
					filled: "",
				},
				shell: "",
				ariaInvalid: "true",
			},
		);
	});

	it("wires the input to upstream's Base UI Field.Root: filled, focused and touched track the control", () =>
	{
		render(
			<Field>
				<Filter />
			</Field>,
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Filter files",
			},
		);
		const field = input.closest("[data-cds=Field]");
		const read = () => (
		{
			filled: field?.hasAttribute("data-filled"),
			focused: field?.hasAttribute("data-focused"),
			touched: field?.hasAttribute("data-touched"),
		});
		const empty = read();
		fireEvent.focus(input);
		fireEvent.change(
			input,
			{
				target:
				{
					value: "src",
				},
			},
		);
		const typing = read();
		fireEvent.blur(input);
		expect(
			{
				empty,
				typing,
				blurred: read(),
				hasId: input.id !== "",
			},
		).toStrictEqual(
			{
				empty:
				{
					filled: false,
					focused: false,
					touched: false,
				},
				typing:
				{
					filled: true,
					focused: true,
					touched: false,
				},
				blurred:
				{
					filled: true,
					focused: false,
					touched: true,
				},
				hasId: true,
			},
		);
	});

	it("disables the input and drops Clear inside a disabled Field", () =>
	{
		render(
			<Field disabled>
				<Filter initial="a" />
			</Field>,
		);
		const input = screen.getByRole(
			"textbox",
			{
				name: "Filter files",
			},
		);
		expect(
			{
				disabled: (input as HTMLInputElement).disabled,
				clear: screen.queryByRole("button"),
				cursor: input.parentElement?.className.split(" ").includes("cursor-default"),
			},
		).toStrictEqual(
			{
				disabled: true,
				clear: null,
				cursor: true,
			},
		);
	});

	it("marks a sized TextInput with data-size and nests an xs Clear under sm, as upstream's size prop does", () =>
	{
		const {unmount} = render(
			<TextInput
				aria-label="Search"
				size="sm"
				value="a"
				onChange={() =>
				{
				}}
				clearable
				onClear={() =>
				{
				}}
			/>,
		);
		const sm =
		{
			shell: screen.getByRole("textbox").parentElement?.getAttribute("data-size"),
			clear: screen
				.getByRole(
					"button",
					{
						name: "Clear",
					},
				)
				.getAttribute("data-size"),
		};
		unmount();
		const base = render(<TextInput aria-label="Search" size="base" />);
		const bareBase = screen.getByRole("textbox").getAttribute("data-size");
		base.unmount();
		render(<TextInput aria-label="Search" size="lg" />);
		expect(
			{
				sm,
				bareBase,
				bareLg: screen.getByRole("textbox").getAttribute("data-size"),
			},
		).toStrictEqual(
			{
				sm:
				{
					shell: "sm",
					clear: "xs",
				},
				bareBase: null,
				bareLg: "lg",
			},
		);
	});

	it("leaves the width to the consumer when fullWidth is off", () =>
	{
		const {unmount} = render(<TextInput aria-label="Search" slotStart={<span />} fullWidth={false} />);
		const slot = screen.getByRole("textbox").parentElement?.className.split(" ") ?? [];
		unmount();
		render(<TextInput aria-label="Search" fullWidth={false} />);
		const bare = screen.getByRole("textbox").className.split(" ");
		expect(
			{
				slot:
				{
					wFull: slot.includes("w-full"),
					minW0: slot.includes("min-w-0"),
				},
				bare: bare.includes("w-full"),
			},
		).toStrictEqual(
			{
				slot:
				{
					wFull: false,
					minW0: false,
				},
				bare: false,
			},
		);
	});

	it("renders the bare form as one input carrying the shell when there are no slots", () =>
	{
		render(<TextInput aria-label="Name" />);
		const input = screen.getByRole("textbox");
		expect(
			{
				cds: input.getAttribute("data-cds"),
				classes: input.className.split(" "),
			},
		).toStrictEqual(
			{
				cds: "TextInput",
				classes: [
					"cds-input",
					"cds-reset",
					...SHELL,
					"pe-md",
					"w-full",
					"placeholder:text-ink-muted",
					"outline-none",
					"focus-visible:outline-hidden",
					"enabled:[&:hover:not(:focus):not([data-invalid])]:shadow-field-hover",
					"disabled:opacity-disabled",
					"focus-visible:shadow-focus",
					"data-[invalid]:focus-visible:shadow-focus-danger",
					"field-fill-hover",
				],
			},
		);
	});
});
