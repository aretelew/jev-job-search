/** Counting a printed page's lines in a real headless Chrome. Skipped where Chrome is not installed. */
import { existsSync } from "node:fs";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { BROWSER } from "../src/config.js";
import { measureLines } from "../src/documents/render.js";

const LONG = "Built live telemetry streaming for the site, relaying radio data from the pits to browsers in real time over a socket, and kept it running.";
const PAGE = (margin: string) => `<!doctype html><html><head><meta charset="utf-8"><style>@page { size: letter; margin: 0.3in ${margin}; } body { margin: 0; font: 10pt Arial, sans-serif; } li { text-align: justify; }</style></head>
<body><ul><li>One short line &amp; done</li><li>${LONG}</li><li>${LONG} ${LONG}</li></ul></body></html>`;

describe.skipIf(!existsSync(BROWSER.chromePath))("counting the lines of a printed page", () => {
  it("counts each list item's lines at the printed width, with its text", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "jev-measure-"));
    const wide = await measureLines(PAGE("0.4in"), path.join(dir, "resume.pdf"));
    expect(wide.map((m) => m.text)[0]).toBe("One short line & done");
    expect(wide.map((m) => m.lines)).toEqual([1, 2, 3]);
    // Wider page margins leave less room on each line.
    const narrow = await measureLines(PAGE("2.5in"), path.join(dir, "resume.pdf"));
    expect(narrow[1]!.lines).toBeGreaterThan(wide[1]!.lines);
    expect(existsSync(path.join(dir, "resume.measure.html"))).toBe(false);
  }, 30_000);
});
