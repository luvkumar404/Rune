import { Box, Text } from "ink";

export const accent = "green";

export function Welcome({
  width,
  project,
}: {
  width: number;
  project: string;
}) {
  return (
    <Box flexDirection="column" paddingY={1}>
      <Box gap={2}>
        {width >= 36 && (
          <Text color={accent} bold>
            {"╱▀▀╲\n▏▰╱ \n▏ ╲ "}
          </Text>
        )}
        <Box flexDirection="column" flexGrow={1}>
          <Text bold>R U N E</Text>
          <Text dimColor wrap="truncate-start">
            {project}
          </Text>
          {width >= 36 && <Text color={accent}>Terminal workspace</Text>}
        </Box>
      </Box>
      <Text dimColor>{"─".repeat(Math.max(0, width))}</Text>
    </Box>
  );
}

export function Picker({
  label,
  choices,
  selected,
}: {
  label: string;
  choices: readonly string[];
  selected: number;
}) {
  return (
    <Box flexDirection="column">
      <Box marginBottom={1}>
        <Text bold>{label}</Text>
      </Box>
      {choices.map((name, i) => (
        <Box key={name}>
          <Text
            color={selected === i ? accent : undefined}
            bold={selected === i}
          >
            {selected === i ? " › " : "   "}
            {i + 1} {name}
          </Text>
        </Box>
      ))}
      <Box marginTop={1}>
        <Text dimColor>
          ↑ ↓ move · Enter select · 1–{choices.length} quick select
        </Text>
      </Box>
    </Box>
  );
}

export function Prompt({
  value,
  cursor,
  placeholder,
}: {
  value: string;
  cursor?: number;
  placeholder?: string;
}) {
  if (cursor === undefined)
    return (
      <Box marginY={1} paddingX={1}>
        <Text>
          <Text color={accent} bold>
            {"You  "}
          </Text>
          {value}
        </Text>
      </Box>
    );
  const current = value[cursor];
  return (
    <Box
      borderStyle="round"
      borderColor={accent}

      paddingX={1}
    >
      <Text color={accent} bold>
        {"❯ "}
      </Text>
      <Text>
        {value.slice(0, cursor)}
        <Text inverse>{current && current !== "\n" ? current : " "}</Text>
        {value.slice(current === "\n" ? cursor : cursor + 1)}
        {!value && placeholder && <Text dimColor> {placeholder}</Text>}
      </Text>
    </Box>
  );
}

export function Footer({
  columns,
  status,
  hint,
}: {
  columns: number;
  status: string;
  hint: string;
}) {
  return (
    <Box justifyContent="space-between" gap={1}>
      {columns >= 38 && (
        <Text dimColor wrap="truncate">
          <Text color={accent}>◆ </Text>
          {status}
        </Text>
      )}
      <Box flexShrink={0}>
        <Text dimColor>{hint}</Text>
      </Box>
    </Box>
  );
}
