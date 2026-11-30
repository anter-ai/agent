/**
 * Key names whose values are replaced with `"[REDACTED]"`.
 *
 * Matching is a substring test, so each alternative also covers its common compounds
 * (`secret` → `client_secret`, `cred` → `credentials`, `pass` → `password`/`passwd`/
 * `passphrase`). `key` is deliberately NOT a bare alternative — it would redact ordinary
 * fields like `monkey`, `keyword`, and `keys_pressed`. The key-shaped names worth catching
 * are enumerated explicitly instead.
 */
const SENSITIVE_KEY_PATTERN = /(authorization|auth[_-]?token|access[_-]?token|refresh[_-]?token|id[_-]?token|bearer|api[_-]?key|apikey|secret[_-]?key|private[_-]?key|public[_-]?key|signing[_-]?key|encryption[_-]?key|[_-]key$|^key$|token|password|passwd|passphrase|secret|credential|cred$|creds|session[_-]?id|cookie|otp|mfa|totp|pin$|ssn|salt|signature|client[_-]?id)/i;
/**
 * Object keys that must never be copied onto a plain object: assigning `__proto__`
 * mutates the target's prototype instead of creating an own property (silently dropping
 * the key), and `constructor`/`prototype` are prototype-chain footguns in the same family.
 * They are preserved as visible, own, redaction-safe markers rather than vanishing.
 */
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
/** Guards against a pathological/self-referential structure blowing the stack. */
const MAX_DEPTH = 32;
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
export function redactToolInput(value) {
    return redact(value, 0, new WeakSet());
}
function redact(value, depth, seen) {
    if (!value || typeof value !== "object")
        return value;
    if (depth > MAX_DEPTH)
        return "[TRUNCATED: max depth exceeded]";
    if (seen.has(value))
        return "[CIRCULAR]";
    seen.add(value);
    try {
        if (Array.isArray(value))
            return value.map((item) => redact(item, depth + 1, seen));
        const obj = value;
        const result = {};
        for (const key of Object.keys(obj)) {
            const redacted = UNSAFE_KEYS.has(key)
                ? "[UNSAFE KEY]"
                : SENSITIVE_KEY_PATTERN.test(key)
                    ? "[REDACTED]"
                    : redact(obj[key], depth + 1, seen);
            // `defineProperty` uses [[DefineOwnProperty]], which creates a real own property
            // even for `__proto__`. Plain `result[key] = …` (and `Object.assign`) use [[Set]],
            // which routes `__proto__` through `Object.prototype`'s setter — mutating the
            // prototype and silently dropping the key from the approver's view.
            Object.defineProperty(result, key, {
                value: redacted,
                enumerable: true,
                writable: true,
                configurable: true,
            });
        }
        return result;
    }
    finally {
        seen.delete(value);
    }
}
