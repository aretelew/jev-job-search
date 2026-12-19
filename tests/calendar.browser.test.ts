/**
 * Date pickers driven through a real Chrome against pages on this machine: a month picker drawn the
 * way Disney's application draws it (PrimeVue: a read-only box, a panel added at the end of the page,
 * a year between two arrows and twelve months), a picker that starts on a decade of years and goes on
 * to the months of the year picked, and a plain calendar of days. Skipped where Chrome is not installed.
 */
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pickDate, stepsAway } from "../src/browser/calendar.js";
import { goto, shownValues } from "../src/browser/session.js";
import { BROWSER } from "../src/config.js";
import { startChrome, type TestChrome } from "./helpers/chrome.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Each box opens its own panel on a click. `start` is the view it opens on.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Apply</title>
<style>body{font:14px sans-serif;margin:24px} .p-datepicker{position:absolute;background:#fff;border:1px solid #999;padding:6px;width:280px}
.cell{display:inline-block;width:60px;padding:4px;cursor:pointer} button{margin:2px}</style></head>
<body>
<div class="phff-form-group"><label for="from">From</label>
<span class="p-calendar phff-calendar" id="pv_1"><input id="from" class="p-inputtext phff-calendar-input" readonly placeholder="Select Date" aria-controls="pv_1_panel"></span></div>
<div class="phff-form-group"><label for="grad">Graduation</label>
<span class="p-calendar phff-calendar" id="pv_2"><input id="grad" class="p-inputtext phff-calendar-input" readonly placeholder="Select Date" aria-controls="pv_2_panel"></span></div>
<div class="field"><label for="day">Start date</label>
<span class="p-calendar" id="pv_3"><input id="day" readonly placeholder="Select Date" aria-controls="pv_3_panel"></span></div>
<script>
const MONTHS = ${JSON.stringify(MONTHS)};
const pad = (n) => String(n).padStart(2, "0");
function picker(input, start) {
  let view = start, year = 2026, month = 12, decade = 2020, panel = null;
  const close = () => { panel && panel.remove(); panel = null; };
  const button = (label, text, on) => { const b = document.createElement("button"); b.type = "button"; b.setAttribute("aria-label", label); b.textContent = text; b.addEventListener("click", on); return b; };
  function draw() {
    if (!panel) { panel = document.createElement("div"); panel.id = input.getAttribute("aria-controls"); panel.className = "p-datepicker p-component"; panel.setAttribute("role", "dialog"); document.body.appendChild(panel); }
    const r = input.getBoundingClientRect();
    panel.style.top = (r.bottom + window.scrollY + 4) + "px"; panel.style.left = r.left + "px";
    panel.innerHTML = "";
    const header = document.createElement("div"); header.className = "p-datepicker-header";
    const step = (d) => () => { if (view === "day") { month += d; if (month < 1) { month = 12; year--; } if (month > 12) { month = 1; year++; } } else if (view === "month") year += d; else decade += 10 * d; draw(); };
    const title = document.createElement("span"); title.className = "p-datepicker-title";
    title.textContent = view === "day" ? MONTHS[month - 1] + " " + year : view === "month" ? String(year) : decade + " - " + (decade + 9);
    header.append(button(view === "day" ? "Previous Month" : view === "month" ? "Previous Year" : "Previous Decade", "<", step(-1)), title, button(view === "day" ? "Next Month" : view === "month" ? "Next Year" : "Next Decade", ">", step(1)));
    panel.appendChild(header);
    const body = document.createElement("div"); panel.appendChild(body);
    const cell = (text, on) => { const c = document.createElement("span"); c.className = "cell p-monthpicker-month"; c.textContent = text; c.addEventListener("click", on); body.appendChild(c); };
    if (view === "year") for (let y = decade; y < decade + 10; y++) cell(String(y), () => { year = y; view = "month"; draw(); });
    else if (view === "month") MONTHS.forEach((m, i) => cell(m + " ", () => { input.value = pad(i + 1) + "/" + year; close(); }));
    else for (let d = 1; d <= new Date(year, month, 0).getDate(); d++) cell(String(d), () => { input.value = pad(month) + "/" + pad(d) + "/" + year; close(); });
  }
  input.addEventListener("click", () => { view = start; draw(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
}
picker(document.getElementById("from"), "month");
picker(document.getElementById("grad"), "year");
picker(document.getElementById("day"), "day");
</script></body></html>`;

describe("how far a picker's heading is from a date", () => {
  const want = { year: 2025, month: 3, day: 1 };
  it("counts months on a calendar of days, years on a month picker, and gives a direction on a decade", () => {
    expect(stepsAway("day", "December 2026", want)).toBe(-21);
    expect(stepsAway("month", "2026", want)).toBe(-1);
    expect(stepsAway("year", "2030 - 2039", want)).toBe(-1);
    expect(stepsAway("year", "2020 - 2029", want)).toBe(0);
    expect(stepsAway("year", "2010 - 2019", want)).toBe(1);
    expect(stepsAway("month", "Choose", want)).toBeNull();
  });
});

describe.skipIf(!existsSync(BROWSER.chromePath))("date pickers, in a real browser", () => {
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

  it("sets a month picker that shows a year and twelve months, a year back from where it opens", async () => {
    const page = await chrome.tab();
    await goto(page, url);
    expect(await pickDate(page, "#from", "2025-03-01")).toBeNull();
    expect((await shownValues(page, ["#from"]))[0]).toBe("03/2025");
    page.close();
  }, 60_000);

  it("follows a picker from a decade of years on to the months of the year picked", async () => {
    const page = await chrome.tab();
    await goto(page, url);
    expect(await pickDate(page, "#grad", "May 2028")).toBeNull();
    expect((await shownValues(page, ["#grad"]))[0]).toBe("05/2028");
    page.close();
  }, 60_000);

  it("still sets a calendar of days, month by month", async () => {
    const page = await chrome.tab();
    await goto(page, url);
    expect(await pickDate(page, "#day", "2026-10-15")).toBeNull();
    expect((await shownValues(page, ["#day"]))[0]).toBe("10/15/2026");
    page.close();
  }, 60_000);
});
