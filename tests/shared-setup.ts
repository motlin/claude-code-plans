import {afterAll} from "vite-plus/test";
import {clearHmrPersistedCollections} from "../src/lib/hmr-persist";
import {resetOutsideProvider} from "../src/lib/outside-provider";

// Only the shared projects run this: their files keep one module graph, while a mocked file loads its source modules
// afresh. Files that render components bare set what settings and SSE events read outside their providers, and
// module-level stores persist through hmrPersist, so put them back after every file as a fresh worker would start them.
// Not in tests/setup.ts: a mocked file that replaces hmr-persist must not find the real one already loaded.
afterAll(() =>
{
	resetOutsideProvider();
	clearHmrPersistedCollections();
});
