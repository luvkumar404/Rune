import { realpath, lstat } from "node:fs/promises";
import {
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
  basename,
  join,
} from "node:path";

function within(root: string, path: string): boolean {
  const difference = relative(root, path);
  return (
    difference !== ".." &&
    !difference.startsWith(`..${sep}`) &&
    !isAbsolute(difference)
  );
}

export class Sandbox {
  private constructor(readonly root: string) {}

  static async create(root: string): Promise<Sandbox> {
    return new Sandbox(await realpath(root));
  }

  async resolve(path: string): Promise<string> {
    const absolute = resolve(this.root, path);
    if (!within(this.root, absolute))
      throw new Error("Path is outside the project directory");
    const resolved = await this.resolveExistingAncestor(absolute);
    if (!within(this.root, resolved))
      throw new Error("Path resolves outside the project directory");
    return resolved;
  }

  display(path: string): string {
    return relative(this.root, path).split(sep).join("/") || ".";
  }

  private async resolveExistingAncestor(path: string): Promise<string> {
    try {
      await lstat(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return join(
        await this.resolveExistingAncestor(dirname(path)),
        basename(path),
      );
    }
    return realpath(path);
  }
}
