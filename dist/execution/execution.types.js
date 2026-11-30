/**
 * Tool and trace shapes for the shared model loop.
 *
 * These match the runtime `LlmClient` tool trace structurally so an adapter can
 * pass runtime tool definitions through without converting call records.
 */
export const DEFAULT_MAX_STEPS = 8;
export const DEFAULT_TEMPERATURE = 0.3;
