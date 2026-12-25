import {Select as BaseSelect} from "@base-ui/react/select";
import {Check, ChevronDown} from "lucide-react";
import {useId} from "react";

import {POPUP_LIST_GUTTER_CLASS, POPUP_LIST_SCROLL_CLASS, POPUP_LISTBOX_CLASS} from "./popup-list-classes";
import {useLayerClass} from "./layer-depth";

/*
 * Upstream's cds Select: its Combobox (`u5`) in `mode:"select"` with `searchable:false`, a labelled
 * outline trigger with a CaretDown, and a popover listbox whose selected row carries a bold check.
 * The control wears upstream's field-fill look; its trigger is a pointer with aria-haspopup=dialog.
 * Local mapping: h-control is h-8, the comfortable radius is rounded-r6, the field gap and the
 * control's end pad use the cds density utilities, the trigger's pad-sm is 2,
 * opacity-disabled is opacity-50 and duration-fast is Tailwind's default transition.
 * Under panels on a fine pointer the trigger is h-control 28px and the rows 28px too (upstream
 * shared-frame combobox row `MM("panels") && density==="comfortable" && !touch ? 28 : 32`).
 */

/** Upstream's `gap-xs flex-col font-sans` field around a labelled Combobox's label and trigger. */
const FIELD_CLASS = "flex w-full flex-col gap-xs font-sans";
const LABEL_CLASS = "text-body text-primary font-medium leading-none";
/** Upstream's `y$ Gv.outline tt.select pe-sm w-full min-w-0`. */
const CONTROL_CLASS =
	"group/cbx inline-flex items-center gap-1.5 h-8 panels-fine:h-7 rounded-r6 font-sans text-body font-control-regular text-primary outline-none transition data-[disabled]:opacity-50 data-[disabled]:pointer-events-none bg-fill-field shadow-field-ring [&:hover:not(:has(:focus-visible)):not([data-disabled])]:shadow-field-hover ps-0 has-[:focus-visible]:shadow-focus pe-sm w-full min-w-0 field-fill field-fill-hover";
/** Upstream's `JR`: the trigger button fills the control. */
const TRIGGER_CLASS =
	"flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 self-stretch ps-2 text-start border-0 bg-transparent p-0 outline-none focus-visible:outline-hidden";
const CARET_CLASS = "me-0.5 size-4 shrink-0 text-muted-as-secondary transition-colors group-hover/cbx:text-secondary";
/** Upstream's popover popup (`oe` + `Yv`), as wide as the trigger and at least 12rem. */
const POPUP_CLASS =
	"flex w-[var(--anchor-width)] min-w-[12rem] max-h-[min(var(--available-height,100dvh),320px)] flex-col rounded-[calc(var(--radius-r6)+0.25rem)] bg-[var(--menu-bg)] text-body font-normal text-primary shadow-[var(--menu-shadow)] outline-none data-[anchor-hidden]:invisible";
/** Upstream's `vE` row. */
const ITEM_CLASS =
	"group/cbx-item flex w-full items-center gap-2 min-h-8 panels-fine:min-h-7 px-3 py-1 rounded-r6 text-body font-normal text-primary select-none outline-none data-[highlighted]:bg-fill-ghost-hover data-[disabled]:opacity-50 data-[disabled]:pointer-events-none";

export interface SelectItem<T extends string>
{
	value: T;
	label: string;
}

/** A visible label, or (upstream's unlabelled combobox) only an accessible name on the trigger. */
type SelectName =
	|
	  {
			label: string;
			ariaLabel?: undefined;
	  }
	|
	  {
			label?: undefined;
			ariaLabel: string;
	  };

export type SelectProps<T extends string> = SelectName &
{
	items: readonly SelectItem<T>[];
	/** Null shows `placeholder` until a pick. */
	value: T | null;
	onChange: (value: T) => void;
	disabled?: boolean;
	/** Upstream's Combobox placeholder, drawn in primary ink while `value` is null. */
	placeholder?: string;
};

/** The selected value's text, or the placeholder: upstream draws both in the control's primary ink. */
const VALUE_CLASS = "min-w-0 flex-1 truncate";

export function Select<T extends string>({
	label,
	ariaLabel,
	items,
	value,
	onChange,
	disabled = false,
	placeholder,
}: SelectProps<T>)
{
	const layer = useLayerClass("combobox");
	const triggerId = useId();
	const control = (
		<BaseSelect.Root
			items={items}
			value={value}
			disabled={disabled}
			onValueChange={(next) =>
			{
				const item = items.find((candidate) => candidate.value === next);
				if (item !== undefined) onChange(item.value);
			}}
		>
			<div data-cds="Combobox" data-disabled={disabled ? "" : undefined} className={CONTROL_CLASS}>
				<BaseSelect.Trigger
					id={triggerId}
					aria-label={ariaLabel}
					aria-haspopup="dialog"
					className={TRIGGER_CLASS}
				>
					<BaseSelect.Value placeholder={placeholder} className={VALUE_CLASS} />
					<ChevronDown aria-hidden="true" strokeWidth={2} className={CARET_CLASS} />
				</BaseSelect.Trigger>
			</div>
			<BaseSelect.Portal>
				<BaseSelect.Positioner
					className={`${layer} outline-none`}
					side="bottom"
					align="start"
					sideOffset={4}
					alignItemWithTrigger={false}
				>
					<BaseSelect.Popup data-cds="Combobox" className={POPUP_CLASS}>
						<div className={POPUP_LIST_GUTTER_CLASS}>
							<div data-cds-sheet-scroll="" className={POPUP_LIST_SCROLL_CLASS}>
								<BaseSelect.List className={POPUP_LISTBOX_CLASS}>
									{items.map((item) => (
										<BaseSelect.Item key={item.value} value={item.value} className={ITEM_CLASS}>
											<BaseSelect.ItemText className="min-w-0 flex-1 truncate">
												{item.label}
											</BaseSelect.ItemText>
											<BaseSelect.ItemIndicator className="shrink-0 text-fill-accent">
												<Check aria-hidden="true" strokeWidth={3} className="size-4" />
											</BaseSelect.ItemIndicator>
										</BaseSelect.Item>
									))}
								</BaseSelect.List>
							</div>
						</div>
					</BaseSelect.Popup>
				</BaseSelect.Positioner>
			</BaseSelect.Portal>
		</BaseSelect.Root>
	);
	// Upstream's unlabelled Combobox sits directly in its host; only a labelled one gets the field.
	if (label === undefined) return control;
	return (
		<div className={FIELD_CLASS}>
			<label htmlFor={triggerId} className={LABEL_CLASS}>
				{label}
			</label>
			{control}
		</div>
	);
}
