import { describe, expect, it } from "vitest";
import type { Service, Stack } from "../../lib/api";
import { serviceTone, stackTone } from "./status";

const svc = (over: Partial<Service>): Service => ({
  name: "s", image: "", state: "running", health: null, status: "", stopped: false,
  version: null, latest: null, update: false, source: null, notes: [], ...over,
});

describe("status", () => {
  it("a service stopped on purpose is not an alarm", () => {
    expect(serviceTone(svc({ state: "exited", stopped: true }))).toBe("muted");
    expect(serviceTone(svc({ state: "exited" }))).toBe("danger");
    expect(serviceTone(svc({ health: "unhealthy" }))).toBe("danger");
  });
  it("a stack is as bad as its worst service", () => {
    const stack = { services: [svc({}), svc({ health: "starting" })] } as Stack;
    expect(stackTone(stack)).toBe("warn");
  });
});
