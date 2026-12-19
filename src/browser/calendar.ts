/**
 * Calendar date pickers: a box that cannot be typed into, with a pop-up of
 * days, months or years. Words cannot fill these. The picker is opened with a
 * real click and turned with its own arrows to the month (days), the year
 * (months) or the decade (years) that holds the date, and the cell is clicked.
 * A picker that goes on to a finer view after the click (a year, then its
 * months) is followed there. The box is then read back and must show the date
 * that was meant, to the part the picker sets: a month picker sets no day.
 */
import { BROWSER } from "../config.js";
import { sleep, type Page } from "./cdp.js";
import { monthOfHeading, showsDate, showsMonth, toYmd, yearsOfHeading, type Ymd } from "../util/dates.js";
import { inTurn, type Point } from "./session.js";

type View = "day" | "month" | "year";
type Calendar = { open: boolean; view: View; heading: string; prev: Point; next: Point; days: { day: number; x: number; y: number }[] };

/** How many arrow presses, and which way, the view's heading is from the one that holds the date. Null when the heading cannot be read. */
export function stepsAway(view: View, heading: string, want: Ymd): number | null {
  if (view === "day") {
    const at = monthOfHeading(heading);
    return at ? (want.year - at.year) * 12 + (want.month - at.month) : null;
  }
  const span = yearsOfHeading(heading);
  if (!span) return null;
  if (view === "month") return want.year - span.from;
  return want.year < span.from ? -1 : want.year > span.to ? 1 : 0;
}

/** The cell of a view that holds the date: its day, its month or its year. */
const cellOf = (view: View, want: Ymd) => (view === "day" ? want.day : view === "month" ? want.month : want.year);

/** True when the box shows the date to the part the last view clicked sets. */
function showsPart(shown: string, want: Ymd, last: View): boolean {
  if (last === "day") return showsDate(shown, want);
  if (last === "month") return showsMonth(shown, want);
  return new RegExp(`\\b${want.year}\\b`).test(shown);
}

/**
 * Picks a date in the calendar that belongs to a date box. Returns null when the box shows the
 * date afterwards, or why it does not.
 */
export function pickDate(page: Page, selector: string, value: string): Promise<string | null> {
  const want = toYmd(value);
  if (!want) return Promise.resolve(`"${value}" is not a date the calendar can be set to`);
  return inTurn(async () => {
    const read = () => page.awj<Calendar>("calendar", selector);
    let cal = await read();
    if (!cal.open) {
      const p = await page.awj<Point>("point", selector);
      if (!p.ok) return "control not found";
      await page.click(p.x, p.y);
      cal = await waitFor(read, (c) => c.open);
    }
    if (!cal.open) return "the calendar did not open";
    let last: View | null = null;
    for (let step = 0; step < BROWSER.calendarTurns && cal.open; step++) {
      const away = stepsAway(cal.view, cal.heading, want);
      if (away === null) return `could not read the calendar's ${cal.view === "day" ? "month" : "year"} from "${cal.heading.slice(0, 40)}"`;
      const before = { view: cal.view, heading: cal.heading };
      if (away !== 0) {
        const arrow = away > 0 ? cal.next : cal.prev;
        if (!arrow.ok) return `the calendar has no arrow to another ${cal.view === "day" ? "month" : "year"}`;
        await page.click(arrow.x, arrow.y);
        cal = await waitFor(read, (c) => c.open && c.heading !== before.heading);
        if (cal.heading === before.heading) return `the calendar did not turn to another ${cal.view === "day" ? "month" : "year"}`;
        continue;
      }
      const cell = cal.days.find((d) => d.day === cellOf(cal.view, want));
      if (!cell) return `the calendar does not offer ${cal.view} ${cellOf(cal.view, want)}`;
      await page.click(cell.x, cell.y);
      last = cal.view;
      if (last === "day") break;
      // A year or a month leads on to a finer view, or closes the picker when that was all it sets.
      cal = await waitFor(read, (c) => !c.open || c.view !== before.view || c.heading !== before.heading);
      if (cal.open && cal.view === before.view && cal.heading === before.heading) break;
    }
    if (!last) return "the calendar could not be turned to the date";
    await sleep(BROWSER.pollMs * 2);
    const shown = await page.awj<string>("shown", selector);
    if (!showsPart(shown, want, last)) return `the date box shows "${shown}" after the ${last} was clicked`;
    // A picker that stays open after the pick is closed, so it does not cover the next field.
    if ((await read()).open) await page.key("Escape");
    return null;
  });
}

async function waitFor<T>(read: () => Promise<T>, done: (v: T) => boolean): Promise<T> {
  const deadline = Date.now() + BROWSER.optionsMs / 2;
  let v = await read();
  while (!done(v) && Date.now() < deadline) {
    await sleep(BROWSER.pollMs);
    v = await read();
  }
  return v;
}
