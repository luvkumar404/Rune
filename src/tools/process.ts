import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { OUTPUT_LIMIT } from "../utils/output.js";

export interface ProcessResult {
  output: string;
  code: number | null;
  timedOut: boolean;
}

export function runProcess(options: {
  executable: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  signal: AbortSignal;
  shell?: boolean;
}): Promise<ProcessResult> {
  options.signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;
    delete env.GEMINI_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    delete env.GOOGLE_API_KEY;
    delete env.RUNE_GOOGLE_CLIENT_SECRET;
    delete env.RUNE_GITHUB_CLIENT_SECRET;
    delete env.MYCLI_GOOGLE_CLIENT_SECRET;
    delete env.MYCLI_GITHUB_CLIENT_SECRET;
    const child = spawn(options.executable, options.args, {
      cwd: options.cwd,
      shell: options.shell ?? false,
      env,
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const stdout = new StringDecoder("utf8");
    const stderr = new StringDecoder("utf8");
    let output = "";
    let omitted = 0;
    let timedOut = false;
    const collect = (text: string) => {
      const available = Math.max(0, OUTPUT_LIMIT - output.length);
      output += text.slice(0, available);
      omitted += Math.max(0, text.length - available);
    };
    child.stdout.on("data", (chunk: Buffer) => collect(stdout.write(chunk)));
    child.stderr.on("data", (chunk: Buffer) => collect(stderr.write(chunk)));

    const abort = () => terminate(child);
    const timer = setTimeout(() => {
      timedOut = true;
      terminate(child);
    }, options.timeoutMs);
    options.signal.addEventListener("abort", abort, { once: true });
    if (options.signal.aborted) abort();

    const cleanup = () => {
      clearTimeout(timer);
      options.signal.removeEventListener("abort", abort);
    };
    child.once("error", (error) => {
      cleanup();
      reject(error);
    });
    child.once("close", (code) => {
      cleanup();
      collect(stdout.end());
      collect(stderr.end());
      if (omitted)
        output += `\n[Output truncated; ${omitted} additional characters omitted]`;
      resolve({ output, code, timedOut });
    });
  });
}

function terminate(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    const killer = spawn(
      "taskkill.exe",
      ["/PID", String(child.pid), "/T", "/F"],
      {
        stdio: "ignore",
        windowsHide: true,
      },
    );
    killer.once("error", () => child.kill());
    killer.once("close", (code) => {
      if (code !== 0) child.kill();
    });
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH")
      child.kill("SIGKILL");
  }
}
