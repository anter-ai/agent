/** A child signal that aborts when `parent` aborts, and can be aborted on its own. */
export declare function linkAbort(parent?: AbortSignal): {
    signal: AbortSignal;
    abort: (reason?: unknown) => void;
    cleanup: () => void;
};
//# sourceMappingURL=linked-abort.d.ts.map