import React, { useEffect, useState, useSyncExternalStore } from "react";
import {
  Box,
  Text,
  Static,
  render,
  useInput,
  useStdout,
  type Instance,
} from "ink";
import { highlight } from "cli-highlight";
import type { AgentEvent } from "../agent/events.js";
import type { Action, Approval } from "../permissions/policy.js";
import type { Todo } from "../tools/todo.js";
import { safeText } from "./terminal.js";

import { Picker, Welcome, Prompt, Footer, accent } from "./rune.js";

interface LogItem {
  id: number;
  kind: "welcome" | "text" | "user" | "tool" | "diff" | "notice" | "error";
  text: string;
}
interface Request {
  label: string;
  secret: boolean;
  history: boolean;
  approval?: boolean;
  choices?: readonly string[];
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}
interface View {
  items: LogItem[];
  streaming: string;
  tool?: string;
  request?: Request;
  busy: boolean;
  model: string;
  auth: string;
  tokens: string;
  cost: string;
  context: string;
  todos: Todo[];
}

function Markdown({ text }: { text: string }) {
  const blocks = text.split(/(```[^\n]*\n[\s\S]*?```)/g);
  return (
    <Box flexDirection="column">
      {blocks.filter(Boolean).map((block, index) => {
        if (block.startsWith("```")) {
          const first = block.indexOf("\n");
          const language = block.slice(3, first).trim();
          const code = block.slice(first + 1, -3).trimEnd();
          let colored = code;
          try {
            colored = highlight(code, {
              language: language || undefined,
              ignoreIllegals: true,
            });
          } catch {
            /* Plain text fallback. */
          }
          return (
            <Box
              key={index}
              flexDirection="column"
              borderStyle="single"
              borderColor="gray"
              paddingX={1}
            >
              {language && <Text dimColor>{language}</Text>}
              <Text>{colored}</Text>
            </Box>
          );
        }
        return (
          <Box key={index} flexDirection="column">
            {block
              .trimEnd()
              .split("\n")
              .map((line, lineIndex) => {
                const heading = /^#{1,6}\s+(.+)$/.exec(line);
                if (heading)
                  return (
                    <Text key={lineIndex} bold color={accent}>
                      {heading[1]}
                    </Text>
                  );
                const sections = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
                return (
                  <Text key={lineIndex}>
                    {sections.map((section, i) =>
                      section.startsWith("**") ? (
                        <Text key={i} bold>
                          {section.slice(2, -2)}
                        </Text>
                      ) : section.startsWith("`") ? (
                        <Text key={i} color={accent}>
                          {section.slice(1, -1)}
                        </Text>
                      ) : (
                        section
                      ),
                    )}
                  </Text>
                );
              })}
          </Box>
        );
      })}
    </Box>
  );
}
function Log({ item }: { item: LogItem }) {
  if (item.kind === "text")
    return (
      <Box marginBottom={1}>
        <Markdown text={item.text} />
      </Box>
    );
  if (item.kind === "diff")
    return (
      <Box flexDirection="column">
        {item.text.split("\n").map((line, i) => (
          <Text
            key={i}
            color={
              line.startsWith("+")
                ? "green"
                : line.startsWith("-")
                  ? "red"
                  : line.startsWith("@@")
                    ? accent
                    : undefined
            }
          >
            {line}
          </Text>
        ))}
      </Box>
    );

  if (item.kind === "user") return <Prompt value={item.text} />;
  return (
    <Text color={item.kind === "error" ? "red" : undefined}>{item.text}</Text>
  );
}

function App({ terminal }: { terminal: InkTerminal }) {
  const { stdout } = useStdout();
  const [columns, setColumns] = useState(stdout.columns || 80);
  useEffect(() => {
    const resize = () => setColumns(stdout.columns || 80);
    stdout.on("resize", resize);
    return () => {
      stdout.off("resize", resize);
    };
  }, [stdout]);
  const padding = columns >= 72 ? 3 : columns >= 30 ? 2 : 0;
  const view = useSyncExternalStore(terminal.subscribe, terminal.snapshot);
  const [input, setInput] = useState("");
  const [cursor, setCursor] = useState(0);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [selected, setSelected] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setSelected(0);
    setInput("");
    setCursor(0);
    setHistoryIndex(-1);
  }, [view.request]);
  useEffect(() => {
    if (!view.busy || view.request) return;
    const timer = setInterval(() => setTick((value) => value + 1), 100);
    return () => clearInterval(timer);
  }, [view.busy, view.request]);
  useInput((value, key) => {
    if (key.ctrl && value === "c") {
      terminal.interrupt();
      return;
    }
    const request = terminal.snapshot().request;
    if (!request) return;
    if (request.choices) {
      const count = request.choices.length;
      if (key.upArrow || key.downArrow) {
        setSelected((i) => (i + (key.upArrow ? count - 1 : 1)) % count);
      } else if (key.return) terminal.submit(String(selected + 1));
      else if (
        !key.ctrl &&
        !key.meta &&
        /^[1-9]$/.test(value) &&
        Number(value) <= count
      )
        terminal.submit(value);
      return;
    }
    if (key.escape && request.approval) {
      terminal.submit("n");
      return;
    }
    if (key.return && !key.shift) {
      if (request.secret && !input) return;
      terminal.submit(input);
      return;
    }
    if (key.upArrow && request.history) {
      const next = Math.max(
        0,
        (historyIndex === -1 ? terminal.history.length : historyIndex) - 1,
      );
      const selected = terminal.history[next];
      if (selected !== undefined) {
        setHistoryIndex(next);
        setInput(selected);
        setCursor(selected.length);
      }
      return;
    }
    if (key.downArrow && request.history) {
      const next = historyIndex + 1;
      const selected = terminal.history[next] ?? "";
      setHistoryIndex(next < terminal.history.length ? next : -1);
      setInput(selected);
      setCursor(selected.length);
      return;
    }
    if (key.leftArrow) {
      setCursor((value) => Math.max(0, value - 1));
      return;
    }
    if (key.rightArrow) {
      setCursor((value) => Math.min(input.length, value + 1));
      return;
    }
    if (key.ctrl && value === "u") {
      setInput("");
      setCursor(0);
      return;
    }
    if (key.backspace || key.delete) {
      if (cursor > 0) {
        setInput(input.slice(0, cursor - 1) + input.slice(cursor));
        setCursor(cursor - 1);
      }
      return;
    }
    if ((key.ctrl && value === "j") || (key.return && key.shift)) value = "\n";
    else if (
      key.ctrl ||
      key.meta ||
      key.tab ||
      key.escape ||
      key.upArrow ||
      key.downArrow
    )
      return;
    if (value) {
      setInput(input.slice(0, cursor) + value + input.slice(cursor));
      setCursor(cursor + value.length);
    }
  });
  const displayed = view.request?.secret
    ? "•".repeat(input.length)
    : safeText(input);

  const width = columns - 2 * padding;
  const usage = [
    view.model.replace(/^gemini:/, ""),
    view.auth,
    view.tokens !== "0 tokens" && view.tokens,
    view.tokens !== "0 tokens" && view.cost,
    view.context,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Box flexDirection="column">
      <Static items={view.items}>
        {(item) => (
          <Box
            key={item.id}
            width={columns}

            paddingX={padding}
            flexDirection="column"
          >
            {item.kind === "welcome" ? (
              <Welcome width={width} project={safeText(process.cwd())} />
            ) : (
              <Log item={item} />
            )}
          </Box>
        )}
      </Static>
      <Box flexDirection="column" paddingX={padding} paddingBottom={1}>
        {view.streaming && <Text>{safeText(view.streaming)}</Text>}
        {view.todos.map((todo, index) => (
          <Text
            key={index}
            color={todo.status === "in_progress" ? accent : undefined}
          >
            {todo.status === "completed"
              ? "✓"
              : todo.status === "in_progress"
                ? "◉"
                : "○"}{" "}
            {safeText(todo.text)}
          </Text>
        ))}
        {view.busy && !view.request && (
          <Text dimColor>
            {["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"][tick % 10]}{" "}
            {view.tool || "Working"}
          </Text>
        )}
        {view.request?.choices ? (
          <Picker
            label={view.request.label}
            choices={view.request.choices}
            selected={selected}
          />
        ) : (
          view.request && (
            <>
              {!view.request.history && (
                <Text color={view.request.approval ? "yellow" : undefined}>
                  {view.request.label}
                </Text>
              )}
              <Prompt
                value={displayed}
                cursor={cursor}
                placeholder={
                  view.request.history
                    ? "Describe a task or type /help"
                    : view.request.secret
                      ? "Input hidden"
                      : undefined
                }
              />
            </>
          )
        )}
        <Footer
          columns={width}
          status={usage || "Authentication"}
          hint={
            view.request?.history
              ? width >= 72
                ? "/help  ·  Ctrl+J newline"
                : "/help"
              : view.request?.approval
                ? "Esc deny"
                : "Ctrl+C cancel"
          }
        />
      </Box>
    </Box>
  );
}

export class InkTerminal {
  readonly history: string[] = [];
  private view: View = {
    items: [{ id: 0, kind: "welcome", text: "" }],
    streaming: "",
    busy: false,
    model: "",
    auth: "",
    tokens: "",
    cost: "",
    context: "",
    todos: [],
  };
  private listeners = new Set<() => void>();
  private nextId = 1;
  private instance: Instance;
  interrupt = () => {};
  constructor() {
    this.instance = render(<App terminal={this} />, { exitOnCtrlC: false });
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.view;
  private update(update: Partial<View>) {
    this.view = { ...this.view, ...update };
    for (const listener of this.listeners) listener();
  }
  log(text: string, kind: LogItem["kind"] = "notice") {
    if (text)
      this.update({
        items: [
          ...this.view.items,
          { id: this.nextId++, kind, text: safeText(text) },
        ],
      });
  }
  notify = (text: string) => this.log(text);
  status(
    values: Partial<
      Pick<View, "model" | "auth" | "tokens" | "cost" | "context" | "todos">
    >,
  ) {
    this.update(values);
  }
  setBusy(busy: boolean) {
    this.update({ busy });
  }
  flush() {
    if (this.view.streaming) {
      this.log(this.view.streaming, "text");
      this.update({ streaming: "" });
    }
  }
  emit = (event: AgentEvent) => {
    switch (event.type) {
      case "text_delta":
        this.update({ streaming: this.view.streaming + event.text });
        break;
      case "tool_start":
        this.flush();
        this.update({ tool: safeText(event.call.name).replaceAll("_", " ") });
        break;
      case "tool_result":
        this.log(
          event.result.isError
            ? `✕ ${this.view.tool ?? "tool"} · ${event.result.content}`
            : `✓ ${this.view.tool ?? "tool"}`,
          event.result.isError ? "error" : "tool",
        );
        this.update({ tool: undefined });
        break;
      case "notice":
        this.flush();
        this.log(event.text);
        break;
      case "context":
        this.status({
          context: `context ${Math.round((event.tokens / event.limit) * 100)}%`,
        });
        break;
      case "todo":
        this.status({ todos: event.todos });
        break;
      case "done":
        this.flush();
        if (event.status !== "completed")
          this.log(`Turn ${event.status.replaceAll("_", " ")}`, "notice");
        break;
    }
  };
  ask(
    label: string,
    secret = false,
    signal?: AbortSignal,
    history = false,
    approval = false,
    choices?: readonly string[],
  ): Promise<string> {
    if (this.view.request) throw new Error("Another prompt is active");
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.update({ request: undefined });
        reject(new Error("Cancelled"));
      };
      const cleanup = () => signal?.removeEventListener("abort", abort);
      signal?.addEventListener("abort", abort, { once: true });
      this.update({
        request: {
          label,
          secret,
          history,
          approval,
          choices,
          resolve: (answer) => {
            cleanup();
            resolve(answer);
          },
          reject: (error) => {
            cleanup();
            reject(error);
          },
        },
      });
      if (signal?.aborted) abort();
    });
  }
  submit(answer: string) {
    const request = this.view.request;
    if (!request) return;
    this.update({ request: undefined });
    if (request.history && answer.trim()) {
      this.history.push(safeText(answer));
      this.log(answer, "user");
    }
    request.resolve(answer);
  }
  cancel() {
    const request = this.view.request;
    if (request) {
      this.update({ request: undefined });
      request.reject(new Error("Cancelled"));
    }
  }
  async approve(action: Action, signal: AbortSignal): Promise<Approval> {
    this.flush();
    this.log(action.description, "tool");
    if (action.diff) this.log(action.diff, "diff");
    const value = (
      await this.ask(
        "Approve? [y] once · [s] session · [a] always (global) · [N] deny",
        false,
        signal,
        false,
        true,
      )
    )
      .trim()
      .toLowerCase();
    return value === "y"
      ? "once"
      : value === "s"
        ? "session"
        : value === "a"
          ? "always"
          : "deny";
  }
  close() {
    this.cancel();
    this.flush();
    this.instance.unmount();
  }
}
