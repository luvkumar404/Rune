import type { Rules } from "../config/settings.js";

export type Decision = "allow" | "ask" | "deny";
export type Approval = "once" | "session" | "always" | "deny";

export interface Action {
  tool: string;
  scope?: string;
  description: string;
  diff?: string;
  defaultPermission: Decision;
}

export function actionRule(action: Action): string {
  return action.scope === undefined
    ? action.tool
    : `${action.tool}(${action.scope})`;
}

export class Policy {
  private readonly sessionRules = new Set<string>();

  constructor(
    private readonly rules: Rules,
    private readonly yolo = false,
    private readonly saveRule: (rule: string) => Promise<void> = async () => {},
  ) {}

  decision(action: Action): Decision {
    const rule = actionRule(action);
    const matches = (rules: string[]) =>
      rules.includes(action.tool) || rules.includes(rule);
    if (matches(this.rules.deny) || action.defaultPermission === "deny")
      return "deny";
    if (this.yolo || this.sessionRules.has(rule)) return "allow";
    if (matches(this.rules.ask)) return "ask";
    if (matches(this.rules.allow)) return "allow";
    return action.defaultPermission;
  }

  async authorize(
    action: Action,
    ask: (action: Action) => Promise<Approval>,
  ): Promise<boolean> {
    const decision = this.decision(action);
    if (decision !== "ask") return decision === "allow";
    const approval = await ask(action);
    const rule = actionRule(action);
    if (approval === "session") this.sessionRules.add(rule);
    if (approval === "always") {
      await this.saveRule(rule);
      this.rules.allow.push(rule);
      this.sessionRules.add(rule);
    }
    return approval !== "deny";
  }
}
