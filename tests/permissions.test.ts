import { describe, expect, it, vi } from "vitest";
import { Policy, type Action } from "../src/permissions/policy.js";

const command: Action = {
  tool: "bash",
  scope: "npm test",
  description: "Run npm test",
  defaultPermission: "ask",
};

describe("permissions", () => {
  it("requires approval for commands by default", async () => {
    const policy = new Policy({ allow: [], ask: [], deny: [] });
    const deny = vi.fn(async () => "deny" as const);
    expect(await policy.authorize(command, deny)).toBe(false);
    expect(deny).toHaveBeenCalledOnce();
  });

  it("denies a matching rule even in yolo mode", async () => {
    const policy = new Policy(
      { allow: ["bash"], ask: [], deny: ["bash(npm test)"] },
      true,
    );
    const ask = vi.fn(async () => "once" as const);
    expect(await policy.authorize(command, ask)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it("scopes session approval to exactly the approved command", async () => {
    const policy = new Policy({ allow: [], ask: [], deny: [] });
    const ask = vi.fn(async () => "session" as const);
    expect(await policy.authorize(command, ask)).toBe(true);
    expect(await policy.authorize(command, ask)).toBe(true);
    expect(ask).toHaveBeenCalledOnce();
    expect(policy.decision({ ...command, scope: "npm install" })).toBe("ask");
  });

  it("saves an always-allow rule", async () => {
    const save = vi.fn(async () => {});
    const policy = new Policy({ allow: [], ask: [], deny: [] }, false, save);
    expect(await policy.authorize(command, async () => "always")).toBe(true);
    expect(save).toHaveBeenCalledWith("bash(npm test)");
    expect(policy.decision(command)).toBe("allow");
  });
});
