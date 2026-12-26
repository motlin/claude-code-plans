import {deferredComponent, deferredModule} from "./deferred-component";

// The rename fields' emoji popup, apart from the composer's surfaces so a field in the sidebar keeps those off Home's cold load.
const emojiSuggestionMenu = deferredModule(async () =>
	import("./emoji-suggestion-menu").then(({EmojiSuggestionMenu}) => (
	{
		EmojiSuggestionMenu,
	})),
);

export const preloadEmojiSuggestionMenu = emojiSuggestionMenu.preload;

/** Fail-open like upstream's: a failed download renders nothing. */
export const DeferredEmojiSuggestionMenu = deferredComponent(emojiSuggestionMenu, "EmojiSuggestionMenu");
