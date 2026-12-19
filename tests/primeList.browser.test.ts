/**
 * A PrimeVue list of several choices, the way Disney's Phenom application draws it: the real input is
 * clipped to nothing inside a box the widget draws, the list is added to the page only while open, and
 * each choice shows as a chip. Driven through a real Chrome against a page on this machine. Skipped
 * where Chrome is not installed.
 */
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyFills } from "../src/browser/fill.js";
import { dump, goto, shownValues } from "../src/browser/session.js";
import { BROWSER } from "../src/config.js";
import { ProfileSchema } from "../src/profile/schema.js";
import { startChrome, type TestChrome } from "./helpers/chrome.js";

const example = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));
const SEL = "#phff-field-reasons";

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Apply</title>
<style>body{font:14px sans-serif;margin:24px} .p-hidden-accessible{clip:rect(0 0 0 0);position:absolute;width:1px;height:1px;overflow:hidden}
.p-hidden-accessible input{width:0;height:0;padding:0;border:0} .p-multiselect{display:inline-flex;width:360px;border:1px solid #999;padding:6px;cursor:pointer}
.panel{position:absolute;background:#fff;border:1px solid #999;width:360px} li{list-style:none;padding:4px;cursor:pointer} .p-chip{display:inline-block;background:#eee;margin-right:4px}</style></head>
<body><form>
<div class="phff-form-group phff-combobox-box" id="reasons"><label for="phff-field-reasons" class="phff-form-field-label"><span>Which of these reasons were important to your decision to apply?</span><span class="phff-required-asterisk">*</span></label>
<div class="p-multiselect p-component" data-pc-name="multiselect" id="ms">
<div class="p-hidden-accessible" data-p-hidden-accessible="true"><input id="phff-field-reasons" type="text" readonly placeholder="Please Select" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="pv_9_list" aria-required="true"></div>
<div class="p-multiselect-label-container"><div class="p-multiselect-label p-placeholder" data-pc-section="label" id="label">Please Select</div></div></div></div>
<button type="submit">Next</button></form>
<script>
const OPTIONS = ["Company reputation", "Opportunity for career advancement", "Other"];
const picked = new Set();
const ms = document.getElementById("ms"), input = document.getElementById("phff-field-reasons"), label = document.getElementById("label");
let panel = null;
function drawLabel() {
  label.innerHTML = "";
  label.className = "p-multiselect-label" + (picked.size ? "" : " p-placeholder");
  if (!picked.size) { label.textContent = "Please Select"; return; }
  for (const o of OPTIONS.filter((x) => picked.has(x))) { const c = document.createElement("div"); c.className = "p-chip"; c.setAttribute("data-pc-name", "chip"); c.innerHTML = '<div class="p-chip-label" data-pc-section="label"></div>'; c.firstChild.textContent = o; label.appendChild(c); }
}
function open() {
  if (panel) return;
  panel = document.createElement("div"); panel.className = "panel";
  const r = ms.getBoundingClientRect(); panel.style.top = (r.bottom + window.scrollY) + "px"; panel.style.left = r.left + "px";
  const ul = document.createElement("ul"); ul.id = "pv_9_list"; ul.setAttribute("role", "listbox"); ul.setAttribute("aria-multiselectable", "true");
  for (const o of OPTIONS) {
    const li = document.createElement("li"); li.setAttribute("role", "option"); li.setAttribute("aria-label", o); li.setAttribute("aria-selected", String(picked.has(o)));
    li.innerHTML = '<span data-pc-section="option"></span>'; li.firstChild.textContent = o;
    li.addEventListener("click", (e) => { e.stopPropagation(); picked.has(o) ? picked.delete(o) : picked.add(o); li.setAttribute("aria-selected", String(picked.has(o))); drawLabel(); });
    ul.appendChild(li);
  }
  panel.appendChild(ul); document.body.appendChild(panel); input.setAttribute("aria-expanded", "true");
}
function close() { if (panel) panel.remove(); panel = null; input.setAttribute("aria-expanded", "false"); }
ms.addEventListener("click", (e) => { e.stopPropagation(); panel ? close() : open(); });
document.addEventListener("click", close);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
</script></body></html>`;

describe.skipIf(!existsSync(BROWSER.chromePath))("a PrimeVue list of several choices, in a real browser", () => {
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

  it("is read as a required question that takes several choices, though its input is clipped to nothing", async () => {
    const page = await chrome.tab();
    await goto(page, url);
    const f = (await dump(page)).fields.find((x) => x.selector === SEL);
    expect(f).toMatchObject({ kind: "combobox", required: true, multiple: true });
    expect(f?.label).toMatch(/reasons were important/);
    expect((await shownValues(page, [SEL]))[0] ?? "").toBe("");
    page.close();
  }, 60_000);

  it("takes its choices through the box it draws, and shows them as chips", async () => {
    const page = await chrome.tab();
    await goto(page, url);
    const fill = { selector: SEL, kind: "combobox" as const, value: "Company reputation, Opportunity for career advancement", values: ["Company reputation", "Opportunity for career advancement"] };
    expect(await applyFills(page, [fill], example)).toEqual([]);
    expect((await shownValues(page, [SEL]))[0]).toBe("Company reputation, Opportunity for career advancement");
    page.close();
  }, 60_000);
});
