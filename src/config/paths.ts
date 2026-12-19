import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function mycliHome(): string {
  return resolve(process.env.MYCLI_HOME?.trim() || join(homedir(), ".mycli"));
}
