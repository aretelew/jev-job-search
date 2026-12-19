/**
 * Workday's "How did you hear about us?" list, driven through a real Chrome against a page on this
 * machine. Its "Other" is a heading with no "Other" under it, the list reopens under the heading pressed
 * last, and a search sent with Enter takes its one match by itself, as the live list does. Skipped where
 * Chrome is not installed.
 */
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fillDropdown } from "../src/browser/dropdowns.js";
import { applyFills } from "../src/browser/fill.js";
import type { Fill } from "../src/browser/report.js";
import { goto, shownValues } from "../src/browser/session.js";
import { BROWSER } from "../src/config.js";
import { ProfileSchema } from "../src/profile/schema.js";
import { startChrome, type TestChrome } from "./helpers/chrome.js";

const example = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));

// The names the live page uses for the box, the item it holds, and the list it opens elsewhere on the page.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Apply</title>
<style>body{font:14px sans-serif;margin:24px} [role=option]{padding:4px;cursor:pointer} [data-automation-id=DELETE_charm]{display:inline-block;width:12px;height:12px;background:#999;margin-left:6px}</style></head>
<body><div data-automation-id="applyFlowPage">
<div data-automation-id="formField-source"><label for="source--source">How Did You Hear About Us?</label>
<div data-automation-id="multiSelectContainer"><ul data-automation-id="selectedItemList" id="picked"></ul>
<input id="source--source" type="text" style="width:320px"></div></div>
<div data-automation-id="activeListContainer" id="list"></div></div>
<script>
const TREE = { "Website": ["Acme Careers Website", "LinkedIn"], "Other": ["Email Job Alert", "Internet search", "Mentorspaces"] };
const LEAVES = Object.values(TREE).flat();
const input = document.getElementById("source--source");
const list = document.getElementById("list");
const picked = document.getElementById("picked");
// The list reopens where it was left: under the heading pressed last.
let level = null;
function pick(s) {
  picked.innerHTML = "";
  const li = document.createElement("li");
  const item = document.createElement("div");
  item.setAttribute("role", "option");
  item.setAttribute("data-automation-id", "selectedItem");
  item.textContent = s;
  const charm = document.createElement("div");
  charm.setAttribute("data-automation-id", "DELETE_charm");
  charm.addEventListener("click", (e) => { e.stopPropagation(); picked.innerHTML = ""; });
  item.appendChild(charm);
  li.appendChild(item);
  picked.appendChild(li);
  list.innerHTML = "";
  input.value = "";
}
function row(s, onPress) {
  const r = document.createElement("div");
  r.setAttribute("role", "option");
  r.textContent = s;
  r.addEventListener("click", onPress);
  list.appendChild(r);
}
function draw() {
  list.innerHTML = "";
  if (level) for (const s of TREE[level]) row(s, () => pick(s));
  else for (const h of Object.keys(TREE)) row(h, () => { level = h; draw(); });
}
input.addEventListener("click", draw);
input.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const q = input.value.toLowerCase();
  const found = LEAVES.filter((s) => s.toLowerCase().includes(q));
  // One match is taken on Enter, and the list closes on it.
  if (found.length === 1) return pick(found[0]);
  list.innerHTML = "";
  for (const s of found) row(s, () => pick(s));
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") list.innerHTML = ""; });
window.reset = () => { level = null; picked.innerHTML = ""; list.innerHTML = ""; input.value = ""; };
</script></body></html>`;

describe.skipIf(!existsSync(BROWSER.chromePath))("a Workday source list with headings, in a real browser", () => {
  let chrome: TestChrome;
  let server: Server;
  let url = "";

  beforeAll(async () => {
    server = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(PAGE));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/apply`;
    chrome = await startChrome();
  }, 30_000);

  afterAll(async () => {
    await chrome?.close();
    await new Promise((resolve) => server?.close(resolve));
  });

  it("answers an Other that is a heading with the choice under it that names nobody, before a source the person named", async () => {
    const page = await chrome.tab();
    await goto(page, url);
    const fill: Fill = { selector: "#source--source", kind: "combobox", value: "Other", alternates: ["LinkedIn"], generic: "Acme" };
    expect(await applyFills(page, [fill], example)).toEqual([]);
    expect((await shownValues(page, ["#source--source"]))[0]).toBe("Internet search");
    expect(fill.picked).toBe("Internet search");
    page.close();
  }, 60_000);

  it("keeps the wanted choice a search took on Enter by itself", async () => {
    const page = await chrome.tab();
    await goto(page, url);
    // The list is left under "Other", where LinkedIn is not: it is found by searching.
    const { why } = await fillDropdown(page, "#source--source", "Other > Internet search", [], true);
    expect(why).toBeNull();
    const out: { picked?: string } = {};
    expect((await fillDropdown(page, "#source--source", "LinkedIn", [], true, out)).why).toBeNull();
    expect((await shownValues(page, ["#source--source"]))[0]).toBe("LinkedIn");
    expect(out.picked).toBe("LinkedIn");
    page.close();
  }, 60_000);

  it("takes off a choice a search took on Enter that is not the wanted one", async () => {
    const page = await chrome.tab();
    await goto(page, url);
    // "Job Alert Email" is on no row. Its first word finds one, which the list takes by itself.
    const { why } = await fillDropdown(page, "#source--source", "Job Alert Email", [], true);
    expect(why).toMatch(/no option matches/);
    expect((await shownValues(page, ["#source--source"]))[0] ?? "").toBe("");
    page.close();
  }, 60_000);
});
