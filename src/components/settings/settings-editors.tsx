import type {ThemedToken} from "@shikijs/core";
import {AlertCircle, Check, ChevronDown, ChevronRight, Plus, RotateCcw, Save, Trash2, X} from "lucide-react";
import {useCallback, useEffect, useId, useRef, useState} from "react";
import {useHighlightedLines} from "../../hooks/use-shiki";
import {useTimedFlag} from "../../hooks/use-timed-flag";
import {useSaveSettingsFile} from "../../lib/api/settings";
import {asRecord, errorMessage} from "../../lib/narrow";
import {withoutKey} from "../../lib/without-key";
import
{
	DEDICATED_EDITOR_KEYS,
	FIELD_DEFINITIONS,
	type FieldDefinition,
	OBJECT_EDITORS,
	type ObjectEditorDef,
	SECTIONS_ORDER,
} from "../../lib/settings-fields";

const FILE_LABELS: Record<string, string> =
{
	"settings.json": "Global Settings",
	"settings.local.json": "Local Settings",
};

const FILE_DESCRIPTIONS: Record<string, string> =
{
	"settings.json": "Shared across machines, checked into dotfiles.",
	"settings.local.json": "Machine-specific overrides, not shared.",
};

type Feedback =
{
	type: "success" | "error";
	text: string;
};

type SettingsFilename = "settings.json" | "settings.local.json";

function isSettingsFilename(filename: string): filename is SettingsFilename
{
	return filename === "settings.json" || filename === "settings.local.json";
}

/** A settings value as a list, or empty when it is not one. */
function listOf(value: unknown): unknown[]
{
	return Array.isArray(value) ? value : [];
}

interface StringSlot
{
	value: string;
	/** Position in the raw list, so edits leave the entries around it untouched. */
	index: number;
}

/** The string entries of a settings list with their raw positions; other entries stay in the list but are not edited. */
function stringSlots(list: readonly unknown[]): StringSlot[]
{
	return list.flatMap((value, index) =>
		typeof value === "string"
			? [
					{
						value,
						index,
					},
				]
			: [],
	);
}

function isString(value: unknown): value is string
{
	return typeof value === "string";
}

function isBoolean(value: unknown): value is boolean
{
	return typeof value === "boolean";
}

function isOptional(value: unknown, isValue: (entry: unknown) => boolean): boolean
{
	return value === undefined || isValue(value);
}

function HighlightedLine({tokens}: {tokens: ThemedToken[]})
{
	return (
		<>
			{tokens.map((token, index) => (
				<span
					key={index}
					style={
					{
						color: token.color,
					}}
				>
					{token.content}
				</span>
			))}
		</>
	);
}

/** Stands in for a file's editor while the app can't read it, so nothing can be saved over it. */
export function UnreadableSettingsFile({filename, path, error}: {filename: string; path: string; error: string})
{
	return (
		<section className="space-y-3">
			<h2 className="text-sm font-semibold text-primary">{FILE_LABELS[filename] ?? filename}</h2>
			<div
				role="alert"
				className="flex items-start gap-2 rounded-md border border-danger-000/30 bg-danger-000/5 px-3 py-2 text-sm text-danger-000"
			>
				<AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
				<span>
					{error}. Fix <span className="font-mono text-xs">{path}</span> in a text editor, then reload.
				</span>
			</div>
		</section>
	);
}

export function JsonEditor({filename, initialContent, path}: {filename: string; initialContent: string; path: string})
{
	const draftRef = useRef(initialContent);
	const [editorValue, setEditorValue] = useState(initialContent);
	const [savedContent, setSavedContent] = useState(initialContent);
	const [feedback, setFeedback] = useState<Feedback | null>(null);
	const [validationError, setValidationError] = useState<string | null>(null);
	const [formatFeedback, showFormatFeedback] = useTimedFlag(1500);
	const saveMutation = useSaveSettingsFile();
	const saving = saveMutation.isPending;

	const validate = useCallback((text: string): string | null =>
	{
		try
		{
			const parsed: unknown = JSON.parse(text);
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
			{
				return "Settings must be a JSON object, not an array or primitive.";
			}
			return null;
		}
		catch (error)
		{
			return errorMessage(error);
		}
	}, []);

	const handleChange = useCallback(
		(event: React.ChangeEvent<HTMLTextAreaElement>) =>
		{
			const value = event.target.value;
			draftRef.current = value;
			setEditorValue(value);
			setValidationError(validate(value));
			setFeedback(null);
		},
		[validate],
	);

	const handleSave = useCallback(async () =>
	{
		const content = draftRef.current;
		const error = validate(content);
		if (error)
		{
			setValidationError(error);
			return;
		}

		if (!isSettingsFilename(filename))
		{
			setFeedback(
				{
					type: "error",
					text: `Cannot save ${filename}`,
				},
			);
			return;
		}
		setFeedback(null);
		try
		{
			const result = await saveMutation.mutateAsync(
				{
					filename,
					content,
				},
			);
			setFeedback(
				{
					type: "success",
					text: `Saved to ${result.path}`,
				},
			);
			const pretty = JSON.stringify(JSON.parse(content), null, 2);
			draftRef.current = pretty;
			setEditorValue(pretty);
			setSavedContent(pretty);
			setValidationError(null);
		}
		catch (error)
		{
			setFeedback(
				{
					type: "error",
					text: errorMessage(error),
				},
			);
		}
	}, [filename, validate, saveMutation]);

	const handleReset = useCallback(() =>
	{
		draftRef.current = savedContent;
		setEditorValue(savedContent);
		setValidationError(null);
		setFeedback(null);
	}, [savedContent]);

	const handleFormat = useCallback(() =>
	{
		const content = draftRef.current;
		const error = validate(content);
		if (error)
		{
			setValidationError(error);
			return;
		}
		const pretty = JSON.stringify(JSON.parse(content), null, 2);
		draftRef.current = pretty;
		setEditorValue(pretty);
		setValidationError(null);
		showFormatFeedback();
	}, [validate, showFormatFeedback]);

	const isDirty = editorValue !== savedContent;
	const lineCount = editorValue.split("\n").length;

	const tokens = useHighlightedLines(editorValue, "json");
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const highlightRef = useRef<HTMLDivElement>(null);

	// Synchronize scroll position between textarea and highlight layer.
	useEffect(() =>
	{
		const textarea = textareaRef.current;
		const highlight = highlightRef.current;
		if (!textarea || !highlight) return undefined;

		function handleScroll(): void
		{
			if (highlight && textarea)
			{
				highlight.scrollTop = textarea.scrollTop;
				highlight.scrollLeft = textarea.scrollLeft;
			}
		}
		textarea.addEventListener("scroll", handleScroll);
		return () =>
		{
			textarea.removeEventListener("scroll", handleScroll);
		};
	}, []);

	return (
		<section className="space-y-3">
			<div>
				<h2 className="text-sm font-semibold text-primary">{FILE_LABELS[filename] ?? filename}</h2>
				<p className="text-xs text-t6 mt-0.5">
					{FILE_DESCRIPTIONS[filename]} <span className="font-mono">{path}</span>
				</p>
			</div>

			<div className="relative rounded-md bg-surface-1">
				{tokens && (
					<div
						ref={highlightRef}
						aria-hidden
						className="absolute inset-0 overflow-hidden rounded-md border border-transparent p-4 font-mono text-xs leading-relaxed pointer-events-none whitespace-pre-wrap break-words"
					>
						{tokens.map((lineTokens, lineIndex) => (
							<div key={lineIndex} className="min-h-[1.625em]">
								<HighlightedLine tokens={lineTokens} />
							</div>
						))}
					</div>
				)}
				<textarea
					ref={textareaRef}
					aria-label={`${FILE_LABELS[filename] ?? filename} JSON`}
					value={editorValue}
					onChange={handleChange}
					spellCheck={false}
					className={`relative w-full rounded-md border p-4 font-mono text-xs leading-relaxed focus:outline-none focus:ring-1 resize-y ${
						tokens
							? "bg-transparent text-transparent caret-primary selection:bg-accent-100/30"
							: "bg-surface-1 text-primary"
					} ${
						validationError
							? "border-danger-000 focus:ring-danger-000"
							: "border-border focus:ring-accent-100"
					}`}
					rows={Math.min(Math.max(lineCount + 2, 10), 40)}
				/>
			</div>

			{validationError && (
				<div className="flex items-start gap-2 rounded-md border border-danger-000/30 bg-danger-000/5 px-3 py-2 text-sm text-danger-000">
					<AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
					<span className="font-mono text-xs">{validationError}</span>
				</div>
			)}

			{feedback && (
				<div
					className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${
						feedback.type === "success"
							? "border-green-200 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-950/30 dark:text-green-300"
							: "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/30 dark:text-red-300"
					}`}
				>
					{feedback.type === "success" ? <Check className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
					{feedback.text}
				</div>
			)}

			<div className="flex items-center gap-2">
				<button
					type="button"
					onClick={() =>
					{
						void handleSave();
					}}
					disabled={saving || validationError !== null || !isDirty}
					className="flex items-center gap-1.5 rounded-md bg-accent-100 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-accent-100/80 disabled:opacity-50"
				>
					<Save className="h-3.5 w-3.5" />
					{saving ? "Saving..." : "Save"}
				</button>
				<button
					type="button"
					onClick={handleFormat}
					disabled={validationError !== null}
					className={`flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm transition-colors hover:bg-fill-ghost-hover disabled:opacity-50 ${
						formatFeedback ? "text-green-600 dark:text-green-400" : "text-secondary"
					}`}
				>
					{formatFeedback && <Check className="h-3.5 w-3.5" />}
					{formatFeedback ? "Formatted" : "Format"}
				</button>
				{isDirty && (
					<button
						type="button"
						onClick={handleReset}
						className="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm text-secondary transition-colors hover:bg-fill-ghost-hover"
					>
						<RotateCcw className="h-3.5 w-3.5" />
						Reset
					</button>
				)}
			</div>
		</section>
	);
}

function groupFieldsBySection(): Map<string, FieldDefinition[]>
{
	const groups = new Map<string, FieldDefinition[]>();
	for (const section of SECTIONS_ORDER)
	{
		groups.set(section, []);
	}
	for (const field of FIELD_DEFINITIONS)
	{
		const existing = groups.get(field.section);
		if (existing)
		{
			existing.push(field);
		}
		else
		{
			groups.set(field.section, [field]);
		}
	}
	return groups;
}

function FormToggle({
	checked,
	onChange,
	id,
	labelledBy,
	label,
}: {
	checked: boolean;
	onChange: (value: boolean) => void;
	id?: string;
	labelledBy?: string;
	label?: string;
})
{
	return (
		<button
			type="button"
			role="switch"
			id={id}
			aria-labelledby={labelledBy}
			aria-label={label}
			aria-checked={checked}
			onClick={() =>
			{
				onChange(!checked);
			}}
			className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
				checked ? "bg-fill-primary" : "bg-fill-control"
			}`}
		>
			<span
				className={`inline-block h-3.5 w-3.5 rounded-full shadow-sm transition-transform motion-reduce:transition-none ${
					checked ? "translate-x-[18px] bg-on-primary" : "translate-x-[3px] bg-white"
				}`}
			/>
		</button>
	);
}

function FormField({
	field,
	value,
	onChange,
}: {
	field: FieldDefinition;
	value: unknown;
	onChange: (key: string, value: unknown) => void;
})
{
	const controlId = useId();
	const labelId = `${controlId}-label`;
	const descriptionId = `${controlId}-description`;
	const labelBlock = (
		<div>
			<label id={labelId} htmlFor={controlId} className="block text-sm font-medium text-primary">
				{field.label}
			</label>
			<div id={descriptionId} className="text-xs text-t6">
				{field.description}
			</div>
		</div>
	);
	switch (field.type)
	{
		case "boolean":
		{
			return (
				<div className="flex items-center justify-between gap-4 py-2">
					{labelBlock}
					<FormToggle
						id={controlId}
						labelledBy={labelId}
						checked={value === true}
						onChange={(checked) =>
						{
							onChange(field.key, checked);
						}}
					/>
				</div>
			);
		}
		case "enum":
		{
			return (
				<div className="flex items-center justify-between gap-4 py-2">
					{labelBlock}
					<select
						id={controlId}
						aria-describedby={descriptionId}
						value={typeof value === "string" ? value : ""}
						onChange={(event) =>
						{
							onChange(field.key, event.target.value);
						}}
						className="rounded-md border border-border bg-surface-1 px-2 py-1 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
					>
						{!field.options?.some((o) => o.value === value) && (
							<option value={typeof value === "string" ? value : ""}>
								{typeof value === "string" ? value : "(not set)"}
							</option>
						)}
						{field.options?.map((option) => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</select>
				</div>
			);
		}
		case "number":
		{
			return (
				<div className="flex items-center justify-between gap-4 py-2">
					{labelBlock}
					<input
						type="number"
						id={controlId}
						aria-describedby={descriptionId}
						value={typeof value === "number" ? value : ""}
						min={field.min}
						max={field.max}
						onChange={(event) =>
						{
							const parsed = Number(event.target.value);
							if (Number.isFinite(parsed))
							{
								onChange(field.key, parsed);
							}
						}}
						className="w-24 rounded-md border border-border bg-surface-1 px-2 py-1 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
					/>
				</div>
			);
		}
		case "string":
		{
			return (
				<div className="flex items-center justify-between gap-4 py-2">
					{labelBlock}
					<input
						type="text"
						id={controlId}
						aria-describedby={descriptionId}
						value={typeof value === "string" ? value : ""}
						onChange={(event) =>
						{
							onChange(field.key, event.target.value);
						}}
						className="w-48 rounded-md border border-border bg-surface-1 px-2 py-1 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
					/>
				</div>
			);
		}
		default:
			return null;
	}
}

// ---------------------------------------------------------------------------
// Dedicated form editors for complex fields
// ---------------------------------------------------------------------------

function EnvEditor({
	value,
	onChange,
}: {
	value: Record<string, unknown>;
	onChange: (key: string, value: unknown) => void;
})
{
	// Non-string values are not editable here but stay in `value`, so saving keeps them.
	const entries = Object.entries(value).filter((entry): entry is [string, string] => isString(entry[1]));
	const [newKey, setNewKey] = useState("");
	const [newValue, setNewValue] = useState("");

	const handleEntryChange = useCallback(
		(oldKey: string, field: "key" | "value", fieldValue: string) =>
		{
			if (field === "key")
			{
				const currentValue = value[oldKey];
				const updated = withoutKey(value, oldKey);
				if (fieldValue)
				{
					updated[fieldValue] = currentValue;
				}
				onChange("env", updated);
			}
			else
			{
				onChange(
					"env",
					{
						...value,
						[oldKey]: fieldValue,
					},
				);
			}
		},
		[value, onChange],
	);

	const handleRemove = useCallback(
		(key: string) =>
		{
			onChange("env", withoutKey(value, key));
		},
		[value, onChange],
	);

	const handleAdd = useCallback(() =>
	{
		if (!newKey.trim()) return;
		const updated =
		{
			...value,
			[newKey.trim()]: newValue,
		};
		onChange("env", updated);
		setNewKey("");
		setNewValue("");
	}, [value, onChange, newKey, newValue]);

	return (
		<div className="py-2">
			<div className="mb-2">
				<div className="text-sm font-medium text-primary">Environment variables</div>
				<div className="text-xs text-t6">Key-value pairs injected into Claude Code's environment</div>
			</div>
			<div className="space-y-1.5">
				{entries.map(([entryKey, entryValue]) => (
					<div key={entryKey} className="flex items-center gap-2">
						<input
							type="text"
							aria-label={`Name of environment variable ${entryKey}`}
							value={entryKey}
							onChange={(event) =>
							{
								handleEntryChange(entryKey, "key", event.target.value);
							}}
							className="w-48 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
							placeholder="KEY"
						/>
						<span className="text-t6">=</span>
						<input
							type="text"
							aria-label={`Value of environment variable ${entryKey}`}
							value={entryValue}
							onChange={(event) =>
							{
								handleEntryChange(entryKey, "value", event.target.value);
							}}
							className="flex-1 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
							placeholder="value"
						/>
						<button
							type="button"
							onClick={() =>
							{
								handleRemove(entryKey);
							}}
							className="rounded p-1 text-t6 hover:bg-fill-ghost-hover hover:text-danger-000"
							title="Remove"
						>
							<Trash2 className="h-3.5 w-3.5" />
						</button>
					</div>
				))}
				<div className="flex items-center gap-2 pt-1">
					<input
						type="text"
						aria-label="New environment variable name"
						value={newKey}
						onChange={(event) =>
						{
							setNewKey(event.target.value);
						}}
						onKeyDown={(event) =>
						{
							if (event.key === "Enter") handleAdd();
						}}
						className="w-48 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-secondary focus:outline-none focus:ring-1 focus:ring-accent-100"
						placeholder="NEW_KEY"
					/>
					<span className="text-t6">=</span>
					<input
						type="text"
						aria-label="New environment variable value"
						value={newValue}
						onChange={(event) =>
						{
							setNewValue(event.target.value);
						}}
						onKeyDown={(event) =>
						{
							if (event.key === "Enter") handleAdd();
						}}
						className="flex-1 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-secondary focus:outline-none focus:ring-1 focus:ring-accent-100"
						placeholder="value"
					/>
					<button
						type="button"
						onClick={handleAdd}
						disabled={!newKey.trim()}
						className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-secondary transition-colors hover:bg-fill-ghost-hover disabled:opacity-50"
					>
						<Plus className="h-3 w-3" />
						Add
					</button>
				</div>
			</div>
		</div>
	);
}

function PermissionListEditor({
	label,
	description,
	entries,
	onUpdate,
}: {
	label: string;
	description: string;
	entries: unknown;
	onUpdate: (updated: unknown[]) => void;
})
{
	const [newEntry, setNewEntry] = useState("");
	const list = listOf(entries);
	const slots = stringSlots(list);

	const handleRemove = useCallback(
		(index: number) =>
		{
			onUpdate(list.filter((_, i) => i !== index));
		},
		[list, onUpdate],
	);

	const handleAdd = useCallback(() =>
	{
		if (!newEntry.trim()) return;
		onUpdate([...list, newEntry.trim()]);
		setNewEntry("");
	}, [list, onUpdate, newEntry]);

	const handleChange = useCallback(
		(index: number, value: string) =>
		{
			onUpdate(list.map((entry, i) => (i === index ? value : entry)));
		},
		[list, onUpdate],
	);

	return (
		<div className="py-2">
			<div className="mb-2">
				<div className="text-sm font-medium text-primary">{label}</div>
				<div className="text-xs text-t6">{description}</div>
			</div>
			<div className="space-y-1">
				{slots.map(({value: entry, index}, position) => (
					<div key={index} className="flex items-center gap-2">
						<input
							type="text"
							aria-label={`${label} entry ${position + 1}`}
							value={entry}
							onChange={(event) =>
							{
								handleChange(index, event.target.value);
							}}
							className="flex-1 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
						/>
						<button
							type="button"
							onClick={() =>
							{
								handleRemove(index);
							}}
							className="rounded p-1 text-t6 hover:bg-fill-ghost-hover hover:text-danger-000"
							title="Remove"
						>
							<Trash2 className="h-3.5 w-3.5" />
						</button>
					</div>
				))}
				<div className="flex items-center gap-2 pt-1">
					<input
						type="text"
						aria-label={`New ${label} entry`}
						value={newEntry}
						onChange={(event) =>
						{
							setNewEntry(event.target.value);
						}}
						onKeyDown={(event) =>
						{
							if (event.key === "Enter") handleAdd();
						}}
						className="flex-1 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-secondary focus:outline-none focus:ring-1 focus:ring-accent-100"
						placeholder="e.g. Bash(ls:*)"
					/>
					<button
						type="button"
						onClick={handleAdd}
						disabled={!newEntry.trim()}
						className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-secondary transition-colors hover:bg-fill-ghost-hover disabled:opacity-50"
					>
						<Plus className="h-3 w-3" />
						Add
					</button>
				</div>
			</div>
		</div>
	);
}

function PermissionsEditor({
	value,
	onChange,
}: {
	value: Record<string, unknown>;
	onChange: (key: string, value: unknown) => void;
})
{
	const defaultMode = typeof value["defaultMode"] === "string" ? value["defaultMode"] : "";
	const defaultModeId = useId();

	const updateList = useCallback(
		(listKey: string, updated: unknown[]) =>
		{
			onChange(
				"permissions",
				{
					...value,
					[listKey]: updated,
				},
			);
		},
		[value, onChange],
	);

	return (
		<div className="space-y-3">
			<PermissionListEditor
				label="Allow"
				description="Tools and patterns always permitted without prompting"
				entries={value["allow"]}
				onUpdate={(updated) =>
				{
					updateList("allow", updated);
				}}
			/>
			<PermissionListEditor
				label="Deny"
				description="Tools and patterns that are blocked"
				entries={value["deny"]}
				onUpdate={(updated) =>
				{
					updateList("deny", updated);
				}}
			/>
			<PermissionListEditor
				label="Ask"
				description="Tools and patterns that require confirmation"
				entries={value["ask"]}
				onUpdate={(updated) =>
				{
					updateList("ask", updated);
				}}
			/>
			<div className="flex items-center justify-between gap-4 py-2">
				<div>
					<label htmlFor={defaultModeId} className="block text-sm font-medium text-primary">
						Default mode
					</label>
					<div className="text-xs text-t6">Permission mode when not otherwise specified</div>
				</div>
				<select
					id={defaultModeId}
					value={defaultMode}
					onChange={(event) =>
					{
						onChange(
							"permissions",
							{
								...value,
								defaultMode: event.target.value || undefined,
							},
						);
					}}
					className="rounded-md border border-border bg-surface-1 px-2 py-1 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
				>
					<option value="">(not set)</option>
					<option value="plan">Plan</option>
					<option value="auto">Auto</option>
				</select>
			</div>
		</div>
	);
}

function StatusLineEditor({
	value,
	onChange,
}: {
	value: Record<string, unknown>;
	onChange: (key: string, value: unknown) => void;
})
{
	const statusType = typeof value["type"] === "string" ? value["type"] : "";
	const command = typeof value["command"] === "string" ? value["command"] : "";
	const padding = typeof value["padding"] === "number" ? value["padding"] : 0;
	const idPrefix = useId();

	const update = useCallback(
		(field: string, fieldValue: unknown) =>
		{
			onChange(
				"statusLine",
				{
					...value,
					[field]: fieldValue,
				},
			);
		},
		[value, onChange],
	);

	return (
		<div className="py-2">
			<div className="mb-2">
				<div className="text-sm font-medium text-primary">Status line</div>
				<div className="text-xs text-t6">Custom status line displayed at the bottom of the TUI</div>
			</div>
			<div className="space-y-2">
				<div className="flex items-center justify-between gap-4">
					<label htmlFor={`${idPrefix}-type`} className="text-xs text-secondary">
						Type
					</label>
					<select
						id={`${idPrefix}-type`}
						value={statusType}
						onChange={(event) =>
						{
							update("type", event.target.value || undefined);
						}}
						className="rounded-md border border-border bg-surface-1 px-2 py-1 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
					>
						<option value="">(not set)</option>
						<option value="command">Command</option>
					</select>
				</div>
				<div className="flex items-center justify-between gap-4">
					<label htmlFor={`${idPrefix}-command`} className="text-xs text-secondary">
						Command
					</label>
					<input
						type="text"
						id={`${idPrefix}-command`}
						value={command}
						onChange={(event) =>
						{
							update("command", event.target.value || undefined);
						}}
						className="flex-1 max-w-sm rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
						placeholder="~/.claude/statusline.sh"
					/>
				</div>
				<div className="flex items-center justify-between gap-4">
					<label htmlFor={`${idPrefix}-padding`} className="text-xs text-secondary">
						Padding
					</label>
					<input
						type="number"
						id={`${idPrefix}-padding`}
						value={padding}
						min={0}
						onChange={(event) =>
						{
							const parsed = Number(event.target.value);
							if (Number.isFinite(parsed)) update("padding", parsed);
						}}
						className="w-20 rounded-md border border-border bg-surface-1 px-2 py-1 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
					/>
				</div>
			</div>
		</div>
	);
}

/** A settings entry this form has no editor for, shown as JSON and saved back unchanged. */
function RawSetting({value}: {value: unknown})
{
	return (
		<pre className="flex-1 overflow-auto rounded-md border border-subtle bg-surface-2 px-2 py-1 font-mono text-xs text-t6">
			{JSON.stringify(value, null, 2)}
		</pre>
	);
}

/** One hook: command hooks are editable, prompt hooks show their prompt, and anything else shows as raw JSON. */
function HookBody({
	hook,
	label,
	onCommandChange,
}: {
	hook: unknown;
	label: string;
	onCommandChange: (command: string) => void;
})
{
	const record = asRecord(hook);
	const command = record?.["command"];
	if (isString(command))
	{
		return (
			<textarea
				aria-label={label}
				value={command}
				onChange={(event) =>
				{
					onCommandChange(event.target.value);
				}}
				className="flex-1 rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100 resize-y"
				rows={Math.min(Math.max(command.split("\n").length, 1), 4)}
				placeholder="command..."
			/>
		);
	}
	const prompt = record?.["prompt"];
	if (record?.["type"] === "prompt" && isString(prompt))
	{
		return (
			<div className="flex-1 rounded-md border border-subtle bg-surface-2 px-2 py-1 text-xs text-secondary">
				<span className="text-t6">Prompt: </span>
				<span className="whitespace-pre-wrap">{prompt}</span>
			</div>
		);
	}
	return <RawSetting value={hook} />;
}

function HooksEditor({
	value,
	onChange,
}: {
	value: Record<string, unknown>;
	onChange: (key: string, value: unknown) => void;
})
{
	const events = Object.keys(value);
	const [expandedEvent, setExpandedEvent] = useState<string | null>(null);
	const [newEventName, setNewEventName] = useState("");

	const EVENT_OPTIONS = [
		"PreToolUse",
		"PostToolUse",
		"Stop",
		"SubagentStop",
		"SessionStart",
		"SessionEnd",
		"UserPromptSubmit",
		"PreCompact",
		"Notification",
	];
	const availableEvents = EVENT_OPTIONS.filter((e) => !events.includes(e));

	const handleAddEvent = useCallback(() =>
	{
		if (!newEventName) return;
		onChange(
			"hooks",
			{
				...value,
				[newEventName]: [],
			},
		);
		setNewEventName("");
		setExpandedEvent(newEventName);
	}, [value, onChange, newEventName]);

	const handleRemoveEvent = useCallback(
		(eventName: string) =>
		{
			onChange("hooks", withoutKey(value, eventName));
			if (expandedEvent === eventName) setExpandedEvent(null);
		},
		[value, onChange, expandedEvent],
	);

	// Every edit rewrites only the entry it targets; entries this editor does not understand are copied through as-is.
	const updateMatchers = (eventName: string, update: (matchers: unknown[]) => unknown[]) =>
	{
		onChange(
			"hooks",
			{
				...value,
				[eventName]: update(listOf(value[eventName])),
			},
		);
	};

	const updateMatcher = (
		eventName: string,
		matcherIndex: number,
		update: (matcher: Record<string, unknown>) => Record<string, unknown>,
	) =>
	{
		updateMatchers(eventName, (matchers) =>
			matchers.map((entry, i) =>
			{
				const matcher = asRecord(entry);
				return i === matcherIndex && matcher !== undefined ? update(matcher) : entry;
			}),
		);
	};

	const updateHooks = (eventName: string, matcherIndex: number, update: (hooks: unknown[]) => unknown[]) =>
	{
		updateMatcher(eventName, matcherIndex, (matcher) => (
		{
			...matcher,
			hooks: update(listOf(matcher["hooks"])),
		}));
	};

	const handleAddMatcher = (eventName: string) =>
	{
		updateMatchers(eventName, (matchers) => [
			...matchers,
			{
				hooks: [
					{
						type: "command",
						command: "",
					},
				],
			},
		]);
	};

	const handleRemoveMatcher = (eventName: string, matcherIndex: number) =>
	{
		updateMatchers(eventName, (matchers) => matchers.filter((_, i) => i !== matcherIndex));
	};

	const handleMatcherFieldChange = (eventName: string, matcherIndex: number, fieldValue: string) =>
	{
		updateMatcher(eventName, matcherIndex, (matcher) =>
			fieldValue
				?
					{
						...matcher,
						matcher: fieldValue,
					}
				: withoutKey(matcher, "matcher"),
		);
	};

	const handleHookCommandChange = (eventName: string, matcherIndex: number, hookIndex: number, command: string) =>
	{
		updateHooks(eventName, matcherIndex, (hooks) =>
			hooks.map((entry, i) =>
			{
				const hook = asRecord(entry);
				return i === hookIndex && hook !== undefined
					?
						{
							...hook,
							command,
						}
					: entry;
			}),
		);
	};

	const handleAddHookCommand = (eventName: string, matcherIndex: number) =>
	{
		updateHooks(eventName, matcherIndex, (hooks) => [
			...hooks,
			{
				type: "command",
				command: "",
			},
		]);
	};

	const handleRemoveHookCommand = (eventName: string, matcherIndex: number, hookIndex: number) =>
	{
		updateHooks(eventName, matcherIndex, (hooks) => hooks.filter((_, i) => i !== hookIndex));
	};

	return (
		<div className="py-2">
			<div className="mb-2">
				<div className="text-sm font-medium text-primary">Hooks</div>
				<div className="text-xs text-t6">
					Event-driven commands that run before/after tool use and other events
				</div>
			</div>
			<div className="space-y-2">
				{events.map((eventName) =>
				{
					const matchers = listOf(value[eventName]);
					const isExpanded = expandedEvent === eventName;
					return (
						<div key={eventName} className="rounded-md border border-border">
							<div className="flex items-center justify-between px-3 py-2">
								<button
									type="button"
									onClick={() =>
									{
										setExpandedEvent(isExpanded ? null : eventName);
									}}
									className="flex items-center gap-1.5 text-sm font-medium text-primary hover:text-accent-100"
								>
									{isExpanded ? (
										<ChevronDown className="h-3.5 w-3.5" />
									) : (
										<ChevronRight className="h-3.5 w-3.5" />
									)}
									{eventName}
									<span className="font-normal text-t6">
										({matchers.length} {matchers.length === 1 ? "rule" : "rules"})
									</span>
								</button>
								<button
									type="button"
									onClick={() =>
									{
										handleRemoveEvent(eventName);
									}}
									className="rounded p-1 text-t6 hover:bg-fill-ghost-hover hover:text-danger-000"
									title="Remove event"
								>
									<Trash2 className="h-3.5 w-3.5" />
								</button>
							</div>
							{isExpanded && (
								<div className="border-t border-border px-3 py-2 space-y-3">
									{matchers.map((entry, matcherIndex) =>
									{
										const matcher = asRecord(entry);
										if (matcher === undefined)
										{
											return <RawSetting key={matcherIndex} value={entry} />;
										}
										return (
											<div
												key={matcherIndex}
												className="rounded-md border border-subtle bg-surface-1 p-2 space-y-2"
											>
												<div className="flex items-center justify-between gap-2">
													<div className="flex items-center gap-2 flex-1">
														<span className="text-xs text-secondary shrink-0">
															Matcher:
														</span>
														<input
															type="text"
															aria-label={`${eventName} rule ${matcherIndex + 1} matcher`}
															value={
																isString(matcher["matcher"]) ? matcher["matcher"] : ""
															}
															onChange={(event) =>
															{
																handleMatcherFieldChange(
																	eventName,
																	matcherIndex,
																	event.target.value,
																);
															}}
															className="flex-1 rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
															placeholder="e.g. Bash (optional)"
														/>
													</div>
													<button
														type="button"
														onClick={() =>
														{
															handleRemoveMatcher(eventName, matcherIndex);
														}}
														className="rounded p-1 text-t6 hover:bg-fill-ghost-hover hover:text-danger-000"
														title="Remove rule"
													>
														<Trash2 className="h-3 w-3" />
													</button>
												</div>
												<div className="space-y-1">
													<span className="text-xs text-secondary">Commands:</span>
													{listOf(matcher["hooks"]).map((hookEntry, hookIndex) => (
														<div key={hookIndex} className="flex items-start gap-2">
															<HookBody
																hook={hookEntry}
																label={`${eventName} rule ${matcherIndex + 1} command ${hookIndex + 1}`}
																onCommandChange={(command) =>
																{
																	handleHookCommandChange(
																		eventName,
																		matcherIndex,
																		hookIndex,
																		command,
																	);
																}}
															/>
															<button
																type="button"
																onClick={() =>
																{
																	handleRemoveHookCommand(
																		eventName,
																		matcherIndex,
																		hookIndex,
																	);
																}}
																className="rounded p-1 text-t6 hover:bg-fill-ghost-hover hover:text-danger-000 mt-0.5"
																title="Remove command"
															>
																<X className="h-3 w-3" />
															</button>
														</div>
													))}
													<button
														type="button"
														onClick={() =>
														{
															handleAddHookCommand(eventName, matcherIndex);
														}}
														className="flex items-center gap-1 text-xs text-secondary hover:text-accent-100"
													>
														<Plus className="h-3 w-3" />
														Add command
													</button>
												</div>
											</div>
										);
									})}
									<button
										type="button"
										onClick={() =>
										{
											handleAddMatcher(eventName);
										}}
										className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-secondary transition-colors hover:bg-fill-ghost-hover"
									>
										<Plus className="h-3 w-3" />
										Add rule
									</button>
								</div>
							)}
						</div>
					);
				})}
				{availableEvents.length > 0 && (
					<div className="flex items-center gap-2 pt-1">
						<select
							aria-label="New hook event"
							value={newEventName}
							onChange={(event) =>
							{
								setNewEventName(event.target.value);
							}}
							className="rounded-md border border-border bg-surface-1 px-2 py-1 text-xs text-secondary focus:outline-none focus:ring-1 focus:ring-accent-100"
						>
							<option value="">Select event...</option>
							{availableEvents.map((e) => (
								<option key={e} value={e}>
									{e}
								</option>
							))}
						</select>
						<button
							type="button"
							onClick={handleAddEvent}
							disabled={!newEventName}
							className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-secondary transition-colors hover:bg-fill-ghost-hover disabled:opacity-50"
						>
							<Plus className="h-3 w-3" />
							Add event
						</button>
					</div>
				)}
			</div>
		</div>
	);
}

function PluginsEditor({
	value,
	onChange,
}: {
	value: Record<string, unknown>;
	onChange: (key: string, value: unknown) => void;
})
{
	// Non-boolean values are not editable here but stay in `value`, so saving keeps them.
	const entries = Object.entries(value)
		.filter((entry): entry is [string, boolean] => isBoolean(entry[1]))
		.toSorted(([a], [b]) => a.localeCompare(b));
	const [newPlugin, setNewPlugin] = useState("");

	const handleToggle = useCallback(
		(pluginName: string, enabled: boolean) =>
		{
			onChange(
				"enabledPlugins",
				{
					...value,
					[pluginName]: enabled,
				},
			);
		},
		[value, onChange],
	);

	const handleRemove = useCallback(
		(pluginName: string) =>
		{
			onChange("enabledPlugins", withoutKey(value, pluginName));
		},
		[value, onChange],
	);

	const handleAdd = useCallback(() =>
	{
		if (!newPlugin.trim()) return;
		onChange(
			"enabledPlugins",
			{
				...value,
				[newPlugin.trim()]: true,
			},
		);
		setNewPlugin("");
	}, [value, onChange, newPlugin]);

	return (
		<div className="py-2">
			<div className="mb-2">
				<div className="text-sm font-medium text-primary">Enabled plugins</div>
				<div className="text-xs text-t6">Toggle marketplace plugins on or off</div>
			</div>
			<div className="space-y-1">
				{entries.map(([pluginName, enabled]) => (
					<div key={pluginName} className="flex items-center justify-between gap-2 py-1">
						<span className="font-mono text-xs text-primary truncate">{pluginName}</span>
						<div className="flex items-center gap-2 shrink-0">
							<FormToggle
								label={pluginName}
								checked={enabled}
								onChange={(checked) =>
								{
									handleToggle(pluginName, checked);
								}}
							/>
							<button
								type="button"
								onClick={() =>
								{
									handleRemove(pluginName);
								}}
								className="rounded p-1 text-t6 hover:bg-fill-ghost-hover hover:text-danger-000"
								title="Remove"
							>
								<Trash2 className="h-3.5 w-3.5" />
							</button>
						</div>
					</div>
				))}
				<div className="flex items-center gap-2 pt-1">
					<input
						type="text"
						aria-label="New plugin"
						value={newPlugin}
						onChange={(event) =>
						{
							setNewPlugin(event.target.value);
						}}
						onKeyDown={(event) =>
						{
							if (event.key === "Enter") handleAdd();
						}}
						className="flex-1 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-secondary focus:outline-none focus:ring-1 focus:ring-accent-100"
						placeholder="plugin-name@marketplace"
					/>
					<button
						type="button"
						onClick={handleAdd}
						disabled={!newPlugin.trim()}
						className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-secondary transition-colors hover:bg-fill-ghost-hover disabled:opacity-50"
					>
						<Plus className="h-3 w-3" />
						Add
					</button>
				</div>
			</div>
		</div>
	);
}

export function StringListEditor({
	label,
	description,
	fieldKey,
	entries,
	onChange,
	placeholder,
}: {
	label: string;
	description: string;
	fieldKey: string;
	entries: unknown;
	onChange: (key: string, value: unknown) => void;
	placeholder?: string;
})
{
	const [newEntry, setNewEntry] = useState("");
	const list = listOf(entries);
	const slots = stringSlots(list);

	const handleRemove = useCallback(
		(index: number) =>
		{
			onChange(
				fieldKey,
				list.filter((_, i) => i !== index),
			);
		},
		[list, onChange, fieldKey],
	);

	const handleAdd = useCallback(() =>
	{
		if (!newEntry.trim()) return;
		onChange(fieldKey, [...list, newEntry.trim()]);
		setNewEntry("");
	}, [list, onChange, fieldKey, newEntry]);

	const handleChange = useCallback(
		(index: number, value: string) =>
		{
			onChange(
				fieldKey,
				list.map((entry, i) => (i === index ? value : entry)),
			);
		},
		[list, onChange, fieldKey],
	);

	return (
		<div className="py-2">
			<div className="mb-2">
				<div className="text-sm font-medium text-primary">{label}</div>
				<div className="text-xs text-t6">{description}</div>
			</div>
			<div className="space-y-1">
				{slots.map(({value: entry, index}, position) => (
					<div key={index} className="flex items-center gap-2">
						<input
							type="text"
							aria-label={`${label} entry ${position + 1}`}
							value={entry}
							onChange={(event) =>
							{
								handleChange(index, event.target.value);
							}}
							className="flex-1 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
						/>
						<button
							type="button"
							onClick={() =>
							{
								handleRemove(index);
							}}
							className="rounded p-1 text-t6 hover:bg-fill-ghost-hover hover:text-danger-000"
							title="Remove"
						>
							<Trash2 className="h-3.5 w-3.5" />
						</button>
					</div>
				))}
				<div className="flex items-center gap-2 pt-1">
					<input
						type="text"
						aria-label={`New ${label} entry`}
						value={newEntry}
						onChange={(event) =>
						{
							setNewEntry(event.target.value);
						}}
						onKeyDown={(event) =>
						{
							if (event.key === "Enter") handleAdd();
						}}
						className="flex-1 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-secondary focus:outline-none focus:ring-1 focus:ring-accent-100"
						placeholder={placeholder ?? "Add entry..."}
					/>
					<button
						type="button"
						onClick={handleAdd}
						disabled={!newEntry.trim()}
						className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-secondary transition-colors hover:bg-fill-ghost-hover disabled:opacity-50"
					>
						<Plus className="h-3 w-3" />
						Add
					</button>
				</div>
			</div>
		</div>
	);
}

function ObjectSummary({label, value}: {label: string; value: unknown})
{
	const [expanded, setExpanded] = useState(false);

	if (value === undefined || value === null) return null;

	const summary =
		typeof value === "object"
			? Array.isArray(value)
				? `${value.length} items`
				: `${Object.keys(value).length} keys`
			: JSON.stringify(value);

	return (
		<div className="py-2">
			<button
				type="button"
				onClick={() =>
				{
					setExpanded(!expanded);
				}}
				className="flex items-center gap-1.5 text-sm font-medium text-primary hover:text-accent-100"
			>
				{expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
				{label}
				<span className="font-normal text-t6">({summary})</span>
			</button>
			{expanded && (
				<pre className="mt-2 max-h-64 overflow-auto rounded-md border border-border bg-surface-1 p-3 font-mono text-xs text-secondary">
					{JSON.stringify(value, null, 2)}
				</pre>
			)}
		</div>
	);
}

export function ObjectFieldsEditor({
	def,
	value,
	onChange,
}: {
	def: ObjectEditorDef;
	value: Record<string, unknown>;
	onChange: (key: string, value: unknown) => void;
})
{
	const update = useCallback(
		(subKey: string, subValue: unknown) =>
		{
			onChange(
				def.key,
				{
					...value,
					[subKey]: subValue,
				},
			);
		},
		[def.key, value, onChange],
	);

	const clear = useCallback(
		(subKey: string) =>
		{
			onChange(def.key, withoutKey(value, subKey));
		},
		[def.key, value, onChange],
	);
	const idPrefix = useId();

	return (
		<div className="py-2">
			<div className="mb-2">
				<div className="text-sm font-medium text-primary">{def.label}</div>
				<div className="text-xs text-t6">{def.description}</div>
			</div>
			<div className="space-y-2">
				{def.fields.map((subField) =>
				{
					const subValue = value[subField.key];
					const controlId = `${idPrefix}-${subField.key}`;
					switch (subField.type)
					{
						case "boolean":
						{
							return (
								<div key={subField.key} className="flex items-center justify-between gap-4">
									<label
										id={`${controlId}-label`}
										htmlFor={controlId}
										className="text-xs text-secondary"
									>
										{subField.label}
									</label>
									<FormToggle
										id={controlId}
										labelledBy={`${controlId}-label`}
										checked={subValue === true}
										onChange={(checked) =>
										{
											update(subField.key, checked);
										}}
									/>
								</div>
							);
						}
						case "number":
						{
							return (
								<div key={subField.key} className="flex items-center justify-between gap-4">
									<label
										id={`${controlId}-label`}
										htmlFor={controlId}
										className="text-xs text-secondary"
									>
										{subField.label}
									</label>
									<input
										type="number"
										id={controlId}
										value={typeof subValue === "number" ? subValue : ""}
										onChange={(event) =>
										{
											const raw = event.target.value;
											if (raw === "")
											{
												clear(subField.key);
												return;
											}
											const parsed = Number(raw);
											if (Number.isFinite(parsed)) update(subField.key, parsed);
										}}
										className="w-24 rounded-md border border-border bg-surface-1 px-2 py-1 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
									/>
								</div>
							);
						}
						case "stringList":
						{
							return (
								<StringListEditor
									key={subField.key}
									label={subField.label}
									description={subField.description ?? ""}
									fieldKey={subField.key}
									entries={subValue}
									onChange={update}
								/>
							);
						}
						case "string":
						{
							return (
								<div key={subField.key} className="flex items-center justify-between gap-4">
									<label
										id={`${controlId}-label`}
										htmlFor={controlId}
										className="text-xs text-secondary"
									>
										{subField.label}
									</label>
									<input
										type="text"
										id={controlId}
										value={typeof subValue === "string" ? subValue : ""}
										onChange={(event) =>
										{
											const raw = event.target.value;
											if (raw === "")
											{
												clear(subField.key);
											}
											else
											{
												update(subField.key, raw);
											}
										}}
										className="w-48 rounded-md border border-border bg-surface-1 px-2 py-1 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
									/>
								</div>
							);
						}
						default:
							return null;
					}
				})}
			</div>
		</div>
	);
}

interface MarketplaceSource
{
	source: string;
	repo?: string;
	path?: string;
	url?: string;
}

interface MarketplaceEntry
{
	source: MarketplaceSource;
	autoUpdate?: boolean;
	url?: string;
}

function isMarketplaceSource(value: unknown): value is MarketplaceSource
{
	const source = asRecord(value);
	return (
		source !== undefined &&
		isString(source["source"]) &&
		isOptional(source["repo"], isString) &&
		isOptional(source["path"], isString) &&
		isOptional(source["url"], isString)
	);
}

function isMarketplaceEntry(value: unknown): value is MarketplaceEntry
{
	const entry = asRecord(value);
	return (
		entry !== undefined &&
		isMarketplaceSource(entry["source"]) &&
		isOptional(entry["autoUpdate"], isBoolean) &&
		isOptional(entry["url"], isString)
	);
}

export function MarketplacesEditor({
	value,
	onChange,
}: {
	value: Record<string, unknown>;
	onChange: (key: string, value: unknown) => void;
})
{
	// Unrecognized entries are not editable here but stay in `value`, so saving keeps them.
	const entries = Object.entries(value).filter((entry): entry is [string, MarketplaceEntry] =>
		isMarketplaceEntry(entry[1]),
	);
	const [expanded, setExpanded] = useState<string | null>(null);
	const [newName, setNewName] = useState("");
	const idPrefix = useId();

	const handleAdd = useCallback(() =>
	{
		const name = newName.trim();
		if (!name) return;
		onChange(
			"extraKnownMarketplaces",
			{
				...value,
				[name]:
				{
					source:
					{
						source: "github",
					},
				},
			},
		);
		setNewName("");
		setExpanded(name);
	}, [value, onChange, newName]);

	const handleRemove = useCallback(
		(name: string) =>
		{
			onChange("extraKnownMarketplaces", withoutKey(value, name));
			if (expanded === name) setExpanded(null);
		},
		[value, onChange, expanded],
	);

	const updateSourceField = useCallback(
		(name: string, field: keyof MarketplaceSource, fieldValue: string) =>
		{
			const entry = value[name];
			if (!isMarketplaceEntry(entry)) return;
			const source: MarketplaceSource =
			{
				...entry.source,
			};
			if (field === "source")
			{
				source.source = fieldValue;
			}
			else if (fieldValue)
			{
				source[field] = fieldValue;
			}
			else
			{
				Reflect.deleteProperty(source, field);
			}
			onChange(
				"extraKnownMarketplaces",
				{
					...value,
					[name]:
					{
						...entry,
						source,
					},
				},
			);
		},
		[value, onChange],
	);

	const updateAutoUpdate = useCallback(
		(name: string, autoUpdate: boolean) =>
		{
			const entry = value[name];
			if (!isMarketplaceEntry(entry)) return;
			onChange(
				"extraKnownMarketplaces",
				{
					...value,
					[name]:
					{
						...entry,
						autoUpdate,
					},
				},
			);
		},
		[value, onChange],
	);

	const updateUrl = useCallback(
		(name: string, url: string) =>
		{
			const entry = value[name];
			if (!isMarketplaceEntry(entry)) return;
			onChange(
				"extraKnownMarketplaces",
				{
					...value,
					[name]: url
						?
							{
								...entry,
								url,
							}
						: withoutKey(
								{
									...entry,
								},
								"url",
							),
				},
			);
		},
		[value, onChange],
	);

	return (
		<div className="py-2">
			<div className="mb-2">
				<div className="text-sm font-medium text-primary">Marketplaces</div>
				<div className="text-xs text-t6">Extra known plugin marketplaces</div>
			</div>
			<div className="space-y-2">
				{entries.map(([name, entry], entryIndex) =>
				{
					const isExpanded = expanded === name;
					const entryId = `${idPrefix}-${entryIndex}`;
					return (
						<div key={name} className="rounded-md border border-border">
							<div className="flex items-center justify-between px-3 py-2">
								<button
									type="button"
									onClick={() =>
									{
										setExpanded(isExpanded ? null : name);
									}}
									className="flex items-center gap-1.5 text-sm font-medium text-primary hover:text-accent-100"
								>
									{isExpanded ? (
										<ChevronDown className="h-3.5 w-3.5" />
									) : (
										<ChevronRight className="h-3.5 w-3.5" />
									)}
									<span className="font-mono text-xs">{name}</span>
								</button>
								<button
									type="button"
									onClick={() =>
									{
										handleRemove(name);
									}}
									className="rounded p-1 text-t6 hover:bg-fill-ghost-hover hover:text-danger-000"
									title="Remove marketplace"
								>
									<Trash2 className="h-3.5 w-3.5" />
								</button>
							</div>
							{isExpanded && (
								<div className="border-t border-border px-3 py-2 space-y-2">
									<div className="flex items-center justify-between gap-4">
										<label
											id={`${entryId}-source-label`}
											htmlFor={`${entryId}-source`}
											className="text-xs text-secondary"
										>
											Source type
										</label>
										<input
											type="text"
											id={`${entryId}-source`}
											value={entry.source.source}
											onChange={(event) =>
											{
												updateSourceField(name, "source", event.target.value);
											}}
											className="w-48 rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
											placeholder="github"
										/>
									</div>
									<div className="flex items-center justify-between gap-4">
										<label
											id={`${entryId}-repo-label`}
											htmlFor={`${entryId}-repo`}
											className="text-xs text-secondary"
										>
											Repo
										</label>
										<input
											type="text"
											id={`${entryId}-repo`}
											value={entry.source.repo ?? ""}
											onChange={(event) =>
											{
												updateSourceField(name, "repo", event.target.value);
											}}
											className="w-48 rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
											placeholder="owner/repo"
										/>
									</div>
									<div className="flex items-center justify-between gap-4">
										<label
											id={`${entryId}-path-label`}
											htmlFor={`${entryId}-path`}
											className="text-xs text-secondary"
										>
											Path
										</label>
										<input
											type="text"
											id={`${entryId}-path`}
											value={entry.source.path ?? ""}
											onChange={(event) =>
											{
												updateSourceField(name, "path", event.target.value);
											}}
											className="w-48 rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
											placeholder="/path"
										/>
									</div>
									<div className="flex items-center justify-between gap-4">
										<label
											id={`${entryId}-source-url-label`}
											htmlFor={`${entryId}-source-url`}
											className="text-xs text-secondary"
										>
											Source URL
										</label>
										<input
											type="text"
											id={`${entryId}-source-url`}
											value={entry.source.url ?? ""}
											onChange={(event) =>
											{
												updateSourceField(name, "url", event.target.value);
											}}
											className="w-48 rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
											placeholder="https://..."
										/>
									</div>
									<div className="flex items-center justify-between gap-4">
										<label
											id={`${entryId}-auto-update-label`}
											htmlFor={`${entryId}-auto-update`}
											className="text-xs text-secondary"
										>
											Auto-update
										</label>
										<FormToggle
											id={`${entryId}-auto-update`}
											labelledBy={`${entryId}-auto-update-label`}
											checked={entry.autoUpdate === true}
											onChange={(checked) =>
											{
												updateAutoUpdate(name, checked);
											}}
										/>
									</div>
									<div className="flex items-center justify-between gap-4">
										<label
											id={`${entryId}-url-label`}
											htmlFor={`${entryId}-url`}
											className="text-xs text-secondary"
										>
											URL
										</label>
										<input
											type="text"
											id={`${entryId}-url`}
											value={entry.url ?? ""}
											onChange={(event) =>
											{
												updateUrl(name, event.target.value);
											}}
											className="w-48 rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-xs text-primary focus:outline-none focus:ring-1 focus:ring-accent-100"
											placeholder="https://..."
										/>
									</div>
								</div>
							)}
						</div>
					);
				})}
				<div className="flex items-center gap-2 pt-1">
					<input
						type="text"
						aria-label="New marketplace name"
						value={newName}
						onChange={(event) =>
						{
							setNewName(event.target.value);
						}}
						onKeyDown={(event) =>
						{
							if (event.key === "Enter") handleAdd();
						}}
						className="flex-1 rounded-md border border-border bg-surface-1 px-2 py-1 font-mono text-xs text-secondary focus:outline-none focus:ring-1 focus:ring-accent-100"
						placeholder="marketplace-name"
					/>
					<button
						type="button"
						onClick={handleAdd}
						disabled={!newName.trim()}
						className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-secondary transition-colors hover:bg-fill-ghost-hover disabled:opacity-50"
					>
						<Plus className="h-3 w-3" />
						Add
					</button>
				</div>
			</div>
		</div>
	);
}

/** An empty array or empty plain object, which the dedicated editors leave behind and saving drops. */
function isEmptyContainer(val: unknown): boolean
{
	if (Array.isArray(val)) return val.length === 0;
	return typeof val === "object" && val !== null && Object.keys(val).length === 0;
}

export function FormEditor({filename, initialContent, path}: {filename: string; initialContent: string; path: string})
{
	const [data, setData] = useState<Record<string, unknown>>(() =>
	{
		try
		{
			return asRecord(JSON.parse(initialContent)) ?? {};
		}
		catch
		{
			return {};
		}
	});
	const [savedData, setSavedData] = useState<Record<string, unknown>>(data);
	const [feedback, setFeedback] = useState<Feedback | null>(null);
	const saveMutation = useSaveSettingsFile();
	const saving = saveMutation.isPending;

	const isDirty = JSON.stringify(data) !== JSON.stringify(savedData);

	const handleFieldChange = useCallback((key: string, value: unknown) =>
	{
		setData((previous) => (
		{
			...previous,
			[key]: value,
		}));
		setFeedback(null);
	}, []);

	const handleSave = useCallback(async () =>
	{
		setFeedback(null);
		try
		{
			const cleaned = Object.fromEntries(
				Object.entries(data).filter(([key, val]) => !DEDICATED_EDITOR_KEYS.has(key) || !isEmptyContainer(val)),
			);
			const content = JSON.stringify(cleaned, null, 2);
			if (!isSettingsFilename(filename))
			{
				setFeedback(
					{
						type: "error",
						text: `Cannot save ${filename}`,
					},
				);
				return;
			}
			const result = await saveMutation.mutateAsync(
				{
					filename,
					content,
				},
			);
			setFeedback(
				{
					type: "success",
					text: `Saved to ${result.path}`,
				},
			);
			setSavedData(
				{
					...data,
				},
			);
		}
		catch (error)
		{
			setFeedback(
				{
					type: "error",
					text: errorMessage(error),
				},
			);
		}
	}, [data, filename, saveMutation]);

	const handleReset = useCallback(() =>
	{
		setData(
			{
				...savedData,
			},
		);
		setFeedback(null);
	}, [savedData]);

	const sectionGroups = groupFieldsBySection();
	const knownKeys = new Set(FIELD_DEFINITIONS.map((f) => f.key));
	const unknownKeys = Object.keys(data).filter(
		(k) => !knownKeys.has(k) && !DEDICATED_EDITOR_KEYS.has(k) && k !== "$schema",
	);

	return (
		<section className="space-y-3">
			<div>
				<h2 className="text-sm font-semibold text-primary">{FILE_LABELS[filename] ?? filename}</h2>
				<p className="text-xs text-t6 mt-0.5">
					{FILE_DESCRIPTIONS[filename]} <span className="font-mono">{path}</span>
				</p>
			</div>

			<div className="space-y-6">
				{Array.from(sectionGroups.entries()).map(([section, fields]) =>
				{
					const relevantFields = fields.filter((f) => data[f.key] !== undefined);
					if (relevantFields.length === 0) return null;
					return (
						<div key={section}>
							<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">{section}</h3>
							<div className="divide-y divide-subtle">
								{relevantFields.map((field) => (
									<FormField
										key={field.key}
										field={field}
										value={data[field.key]}
										onChange={handleFieldChange}
									/>
								))}
							</div>
						</div>
					);
				})}

				<div>
					<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">Environment</h3>
					<EnvEditor value={asRecord(data["env"]) ?? {}} onChange={handleFieldChange} />
				</div>

				<div>
					<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">Permissions</h3>
					<PermissionsEditor value={asRecord(data["permissions"]) ?? {}} onChange={handleFieldChange} />
				</div>

				<div>
					<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">Status Line</h3>
					<StatusLineEditor value={asRecord(data["statusLine"]) ?? {}} onChange={handleFieldChange} />
				</div>

				<div>
					<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">Hooks</h3>
					<HooksEditor value={asRecord(data["hooks"]) ?? {}} onChange={handleFieldChange} />
				</div>

				<div>
					<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">Plugins</h3>
					<PluginsEditor value={asRecord(data["enabledPlugins"]) ?? {}} onChange={handleFieldChange} />
				</div>

				<div>
					<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">MCP Servers</h3>
					<StringListEditor
						label="Enabled MCP JSON servers"
						description="MCP servers from project .mcp.json to auto-enable"
						fieldKey="enabledMcpjsonServers"
						entries={data["enabledMcpjsonServers"]}
						onChange={handleFieldChange}
						placeholder="server-name"
					/>
					<StringListEditor
						label="Additional directories"
						description="Extra directories Claude Code can access"
						fieldKey="additionalDirectories"
						entries={data["additionalDirectories"]}
						onChange={handleFieldChange}
						placeholder="/path/to/dir"
					/>
				</div>

				<div>
					<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">Models</h3>
					<StringListEditor
						label="Available models"
						description="Models the model picker may launch; unset allows every model"
						fieldKey="availableModels"
						entries={data["availableModels"]}
						onChange={handleFieldChange}
						placeholder="opus"
					/>
				</div>

				<div>
					<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">Marketplaces</h3>
					<MarketplacesEditor
						value={asRecord(data["extraKnownMarketplaces"]) ?? {}}
						onChange={handleFieldChange}
					/>
				</div>

				{OBJECT_EDITORS.map((def) => (
					<div key={def.key}>
						<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">{def.label}</h3>
						<ObjectFieldsEditor
							def={def}
							value={asRecord(data[def.key]) ?? {}}
							onChange={handleFieldChange}
						/>
					</div>
				))}

				{unknownKeys.length > 0 && (
					<div>
						<h3 className="text-xs font-semibold uppercase tracking-wider text-t6 mb-1">Other</h3>
						<div className="divide-y divide-subtle">
							{unknownKeys.map((key) => (
								<ObjectSummary key={key} label={key} value={data[key]} />
							))}
						</div>
					</div>
				)}
			</div>

			{feedback && (
				<div
					className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${
						feedback.type === "success"
							? "border-green-200 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-950/30 dark:text-green-300"
							: "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/30 dark:text-red-300"
					}`}
				>
					{feedback.type === "success" ? <Check className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
					{feedback.text}
				</div>
			)}

			<div className="flex items-center gap-2">
				<button
					type="button"
					onClick={() =>
					{
						void handleSave();
					}}
					disabled={saving || !isDirty}
					className="flex items-center gap-1.5 rounded-md bg-accent-100 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-accent-100/80 disabled:opacity-50"
				>
					<Save className="h-3.5 w-3.5" />
					{saving ? "Saving..." : "Save"}
				</button>
				{isDirty && (
					<button
						type="button"
						onClick={handleReset}
						className="flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm text-secondary transition-colors hover:bg-fill-ghost-hover"
					>
						<RotateCcw className="h-3.5 w-3.5" />
						Reset
					</button>
				)}
			</div>
		</section>
	);
}
