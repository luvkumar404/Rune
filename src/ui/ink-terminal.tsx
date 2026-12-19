import React, { useEffect, useState, useSyncExternalStore } from "react";
import { Box, Text, Static, render, useInput, type Instance } from "ink";
import { highlight } from "cli-highlight";
import type { AgentEvent } from "../agent/events.js";
import type { Action, Approval } from "../permissions/policy.js";
import type { Todo } from "../tools/todo.js";
import { safeText } from "./terminal.js";

interface LogItem {
  id: number;
  kind: "text" | "user" | "tool" | "diff" | "notice" | "error";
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
                    <Text key={lineIndex} bold color="cyan">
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
                        <Text key={i} color="cyan">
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
                    ? "cyan"
                    : undefined
            }
          >
            {line}
          </Text>
        ))}
      </Box>
    );
  const color =
    item.kind === "user"
      ? "cyan"
      : item.kind === "error"
        ? "red"
        : item.kind === "tool"
          ? "yellow"
          : undefined;
  return (
    <Text color={color} dimColor={item.kind === "notice"}>
      {item.kind === "user" ? "› " : ""}
      {item.text}
    </Text>
  );
}

function App({ terminal }: { terminal: InkTerminal }) {
  const view = useSyncExternalStore(terminal.subscribe, terminal.snapshot);
  const [input, setInput] = useState("");
  const [cursor, setCursor] = useState(0);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setInput("");
    setCursor(0);
    setHistoryIndex(-1);
  }, [view.request]);
  useEffect(() => {
    if (!view.busy) return;
    const timer = setInterval(() => setTick((value) => value + 1), 100);
    return () => clearInterval(timer);
  }, [view.busy]);
  useInput((value, key) => {
    if (key.ctrl && value === "c") {
      terminal.interrupt();
      return;
    }
    const request = terminal.snapshot().request;
    if (!request) return;
    if (request.choices) {
      const choice = value.trim();
      if (!key.ctrl && !key.meta && request.choices.includes(choice))
        terminal.submit(choice);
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
  const spinner = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"][tick % 10];
  return (
    <Box flexDirection="column">
      <Static items={view.items}>
        {(item) => <Log key={item.id} item={item} />}
      </Static>
      {view.streaming && <Text>{safeText(view.streaming)}</Text>}
      {view.todos.length > 0 && (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor="gray"
          paddingX={1}
        >
          <Text bold>Tasks</Text>
          {view.todos.map((todo, index) => (
            <Text
              key={index}
              color={
                todo.status === "completed"
                  ? "green"
                  : todo.status === "in_progress"
                    ? "yellow"
                    : undefined
              }
            >
              {todo.status === "completed"
                ? "✓"
                : todo.status === "in_progress"
                  ? "●"
                  : "○"}{" "}
              {safeText(todo.text)}
            </Text>
          ))}
        </Box>
      )}
      {view.busy && !view.request && (
        <Text color="cyan">{spinner} Working · Ctrl+C to cancel</Text>
      )}
      {view.request && (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={view.request.approval ? "yellow" : "cyan"}
          paddingX={1}
        >
          <Text bold color={view.request.approval ? "yellow" : "cyan"}>
            {view.request.label}
          </Text>
          <Text>
            {displayed.slice(0, cursor)}
            <Text inverse>{displayed[cursor] ?? " "}</Text>
            {displayed.slice(cursor + 1)}
          </Text>
          {view.request.history && (
            <Text dimColor>
              Enter to send · Ctrl+J for newline · ↑/↓ history
            </Text>
          )}
        </Box>
      )}
      <Text dimColor>
        {view.model || "rune"}
        {view.auth ? ` · ${view.auth}` : ""}
        {view.tokens ? ` · ${view.tokens}` : ""}
        {view.cost ? ` · ${view.cost}` : ""}
        {view.context ? ` · ${view.context}` : ""}
      </Text>
    </Box>
  );
}

export class InkTerminal {
  readonly history: string[] = [];
  private view: View = {
    items: [],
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
        this.log(`⟡ ${event.call.name}`, "tool");
        break;
      case "tool_result":
        this.log(
          event.result.isError ? `  ${event.result.content}` : "  Done",
          event.result.isError ? "error" : "tool",
        );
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
