/**
 * Upstream's message block shape, whose border and background use claude.ai's legacy numeric palette (border 400,
 * background 000 at 50%). That palette is retired locally, so the classes name the tokens it stands for: the border
 * token, and surface-3 (upstream's fizzy remap gives its background-000 class the surface-3 rule). Mermaid diagrams
 * and question option previews' code boxes share it.
 */
export const MSG_BLOCK_SHAPE = "rounded-[var(--msg-block-radius,0.5rem)] border-0.5 border-border bg-surface-3/50";
