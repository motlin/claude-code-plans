import
{
	Bell,
	Code,
	FileCog,
	Gauge,
	HardDrive,
	type LucideIcon,
	MessagesSquare,
	Plug,
	Puzzle,
	Scroll,
	ScrollText,
	Server,
	Settings,
	Sparkles,
	Wrench,
} from "lucide-react";
import type {CustomizeSection, SettingsTab} from "../../lib/settings-hash";

/** The glyph shown before each Settings tab in the nav and in search-result breadcrumbs. */
export const SETTINGS_TAB_ICONS =
{
	general: Settings,
	notifications: Bell,
	usage: Gauge,
	"claude-code": Code,
	transcript: ScrollText,
	sessions: MessagesSquare,
	application: Server,
	"ai-features": Sparkles,
	"claude-config": FileCog,
	setup: Wrench,
	storage: HardDrive,
} satisfies Record<SettingsTab, LucideIcon>;

/** The glyph before each Customize section in the Settings nav, matching its list rows. */
export const CUSTOMIZE_SECTION_ICONS =
{
	skills: Scroll,
	connectors: Plug,
	plugins: Puzzle,
} satisfies Record<CustomizeSection, LucideIcon>;
