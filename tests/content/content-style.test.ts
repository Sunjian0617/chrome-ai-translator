import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("content styles", () => {
  const css = readFileSync(
    join(process.cwd(), "src/styles/content.css"),
    "utf8"
  );

  it("anchors selection cards by explicit coordinates instead of the top right corner", () => {
    expect(css).toMatch(/\.ai-translator-selection-card\s*{[^}]*position:\s*fixed/s);
    expect(css).not.toMatch(/\.ai-translator-selection-card\s*{[^}]*right:\s*18px/s);
  });

  it("keeps page translation progress visible while scrolling", () => {
    expect(css).toMatch(/\.ai-translator-page-status\s*{[^}]*position:\s*fixed/s);
    expect(css).toMatch(/\.ai-translator-page-status\s*{[^}]*z-index:\s*2147483647/s);
  });

  it("renders page translations as natural bilingual text instead of white labels", () => {
    expect(css).toMatch(/\.ai-translator-page-translation\s*{[^}]*color:\s*inherit/s);
    expect(css).toMatch(/\.ai-translator-page-translation\s*{[^}]*background:\s*transparent/s);
    expect(css).toMatch(/\.ai-translator-page-translation\s*{[^}]*border:\s*0/s);
    expect(css).not.toMatch(/\.ai-translator-page-translation\s*{[^}]*color:\s*#1d4ed8/s);
    expect(css).not.toMatch(/\.ai-translator-page-translation\s*{[^}]*background:\s*#f8fafc/s);
  });
});
