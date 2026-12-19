import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";

export function runeEnv(name: string): string | undefined {
  return (
    process.env[`RUNE_${name}`]?.trim() || process.env[`MYCLI_${name}`]?.trim()
  );
}

export function runeHome(): string {
  const override = runeEnv("HOME");
  if (override) return resolve(override);
  const current = join(homedir(), ".rune");
  const legacy = join(homedir(), ".mycli");
  return resolve(!existsSync(current) && existsSync(legacy) ? legacy : current);
}
