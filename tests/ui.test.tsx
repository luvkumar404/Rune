import { stripVTControlCharacters } from "node:util";
import { renderToString } from "ink";
import { expect, it } from "vitest";
import { Footer, Prompt, Welcome, Picker } from "../src/ui/rune.js";

it("shows the current workspace and keeps shortcuts visible at different widths", () => {
  for (const columns of [20, 40, 80, 120]) {
    const banner = stripVTControlCharacters(
      renderToString(
        <Welcome width={columns} project="/some/long/path/workspace" />,
        { columns },
      ),
    );
    expect(banner).toContain("R U N E");
    expect(banner).toContain("workspace");
    const bar = stripVTControlCharacters(
      renderToString(
        <Footer
          columns={columns}
          status="gemini · signed in · 100 tokens · context 10%"
          hint="/help"
        />,
        { columns },
      ),
    );
    expect(bar.trim()).toMatch(/\/help$/);
    expect(bar.trim()).not.toContain("\n");
  }
});

it("keeps input intact while moving the cursor and separates submitted messages", () => {
  const value = "fix the failing test";
  for (const cursor of [0, 5, value.length]) {
    const line = renderToString(<Prompt value={value} cursor={cursor} />);
    expect(stripVTControlCharacters(line)).toContain("❯ " + value);
  }
  expect(
    stripVTControlCharacters(renderToString(<Prompt value={value} />)),
  ).toContain("You  " + value);
});

it("marks the selected sign-in method", () => {
  const menu = renderToString(
    <Picker
      label="Sign in"
      choices={["Google", "GitHub", "Gemini"]}
      selected={2}
    />,
  );
  expect(stripVTControlCharacters(menu)).toContain("› 3 Gemini");
});
