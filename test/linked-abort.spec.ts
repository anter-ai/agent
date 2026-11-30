import { describe, expect, it } from "@jest/globals";
import { linkAbort } from "../src/agent/linked-abort.js";

describe("linkAbort", () => {
  it("aborts on its own when there is no parent", () => {
    const linked = linkAbort();
    expect(linked.signal.aborted).toBe(false);
    linked.abort("stop");
    expect(linked.signal.aborted).toBe(true);
    expect(linked.signal.reason).toBe("stop");
    linked.cleanup();
  });

  it("starts aborted when the parent is already aborted", () => {
    const parent = new AbortController();
    parent.abort("prior");
    const linked = linkAbort(parent.signal);
    expect(linked.signal.aborted).toBe(true);
    expect(linked.signal.reason).toBe("prior");
    linked.cleanup();
  });

  it("follows a later parent abort until cleanup", () => {
    const parent = new AbortController();
    const linked = linkAbort(parent.signal);
    parent.abort("later");
    expect(linked.signal.reason).toBe("later");

    const parent2 = new AbortController();
    const detached = linkAbort(parent2.signal);
    detached.cleanup();
    parent2.abort("ignored");
    expect(detached.signal.aborted).toBe(false);
    detached.abort();
    expect(detached.signal.aborted).toBe(true);
  });
});
