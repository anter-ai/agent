/**
 * Deep-clones a tool-call input, replacing the value of any object key that looks
 * secret-shaped (matches {@link SENSITIVE_KEY_PATTERN}) with `"[REDACTED]"`. Used
 * before persisting or logging tool inputs, and before showing a pending tool call to
 * a human approver, so credentials never land at rest or on screen.
 *
 * Arrays and nested objects are walked recursively; primitives pass through unchanged.
 *
 * **Structural fidelity is a security property here, not a nicety.** The output of this
 * function is what a human approves; the raw input is what actually executes. Any key
 * that silently disappeared in translation would mean approving something other than
 * what runs, so unsafe keys ({@link UNSAFE_KEYS}) are preserved as own properties on a
 * null-prototype object, cycles are marked rather than followed, and depth overflow is
 * marked rather than truncated silently.
 *
 * Key matching is name-based only — it does not inspect values, so a secret embedded in
 * an innocuously-named field (`{ url: "https://x?token=abc" }`) still passes through.
 * Treat this as defense-in-depth, not a guarantee.
 *
 * @example
 * ```ts
 * redactToolInput({ url: "https://api.example.com", apiKey: "sk-123" });
 * // => { url: "https://api.example.com", apiKey: "[REDACTED]" }
 * ```
 */
export declare function redactToolInput(value: unknown): unknown;
//# sourceMappingURL=redact-tool-input.d.ts.map