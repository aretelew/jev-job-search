/**
 * The tailored documents as pages: plain HTML with system fonts, printed to PDF by the runner's
 * own Chrome over the DevTools protocol. No LaTeX, no library. Everything from the profile and
 * the writer is escaped before it reaches the page.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BROWSER, childEnv, DOCUMENTS, PATHS } from "../config.js";
import type { QueueEntry } from "../jobs/queue.js";
import { basedIn, monthName, type Profile } from "../profile/schema.js";
import type { Tailored } from "./tailor.js";
import { renderTemplate, type View } from "./template.js";
import { activeTemplate } from "./templates.js";
import { pathToFileURL } from "node:url";
import { z } from "zod";

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** A month and year in words: "May 2026", or "Sep 2026" short. */
const monthYear = (month: number, year: number, short = true) => `${short ? monthName(month).slice(0, 3) : monthName(month)} ${year}`;
/** "2026-05" or "2026-05-01" as "May 2026" (short months), or "September 2026" in full; anything else as it is. */
const asMonth = (s: string, short: boolean) => {
  const m = /^(\d{4})-(\d{2})/.exec(s.trim());
  return m ? monthYear(Number(m[2]), Number(m[1]), short) : s;
};
export const prettyMonth = (s: string) => asMonth(s, true);
const span = (start: string, end: string, current: boolean) => `${prettyMonth(start)} to ${current ? "present" : prettyMonth(end)}`;
const endWord = (end: string, current: boolean) => (current || !end || /present|current|now/i.test(end) ? "Present" : asMonth(end, false));

/** True when a draft's name for a job or project is the profile's: one holds the other. */
export const sameName = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase()) || b.toLowerCase().includes(a.toLowerCase());
/** A link as a resume prints it: without its https://, www. or a trailing slash. */
const bareLink = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

/** Everything a resume template may print, already in words: dates as "May 2026", the contact line joined. */
export function resumeView(profile: Profile, t: Tailored): View {
  const exp = t.experience.map((e) => {
    const src = profile.experience.find((x) => sameName(x.company, e.company));
    return { title: e.title, company: e.company, location: src?.location ?? "", when: src ? span(src.start, src.end, src.current) : "", start: src ? asMonth(src.start, false) : "", end: src ? endWord(src.end, src.current) : "", bullets: e.bullets };
  });
  const projects = t.projects.map((p) => {
    const src = profile.projects.find((x) => sameName(x.name, p.name));
    const current = !src?.end || /present|current|now/i.test(src.end);
    return { name: p.name, role: src?.role ?? "", link: src?.link ? src.link.replace(/^https?:\/\/(www\.)?/, "") : "", url: src?.link ?? "", when: src ? span(src.start, src.end, current) : "", start: src ? asMonth(src.start, false) : "", end: src ? endWord(src.end, current) : "", bullets: p.bullets };
  });
  const education = profile.education.map((e) => ({
    degree: e.degree,
    field: e.field,
    minor: e.minor ?? "",
    school: e.school,
    when: `${e.startYear} to ${e.status === "in_progress" ? "expected " : ""}${monthYear(e.gradMonth, e.gradYear)}`,
    grad: monthYear(e.gradMonth, e.gradYear, false),
    expected: e.status === "in_progress",
  }));
  return {
    ...contactParts(profile),
    name: `${profile.name.first} ${profile.name.last}`,
    headline: t.headline,
    contact: contactText(profile),
    summary: t.summary,
    skills: t.skills.join(" \u00b7 "),
    skillList: t.skills,
    experience: exp,
    projects,
    education,
  };
}

/** Everything a cover letter template may print. */
export function coverView(profile: Profile, entry: { job: { company: string; title: string } }, t: Tailored): View {
  const letter = t.coverLetter;
  if (!letter) throw new Error("no cover letter was written");
  const name = `${profile.name.first} ${profile.name.last}`;
  const stripped = letter.closing.replace(new RegExp(`[,\\s]*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.?\\s*$`, "i"), "").trim();
  return {
    ...contactParts(profile),
    name,
    contact: contactText(profile),
    date: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
    company: entry.job.company,
    role: entry.job.title,
    greeting: letter.greeting,
    paragraphs: letter.paragraphs,
    closing: stripped ? (stripped.endsWith(",") ? stripped : `${stripped},`) : "Sincerely,",
  };
}

/** The profile's links that are set, by name. */
const linksOf = (profile: Profile) => Object.fromEntries(Object.entries(profile.links ?? {}).filter(([, v]) => typeof v === "string" && v)) as Record<string, string>;

/** The contact line in pieces, for a template that prints only some of them: the links without their https://. */
const contactParts = (profile: Profile) => {
  const at = basedIn(profile);
  const links = linksOf(profile);
  const site = links.website || links.portfolio || "";
  return {
    email: profile.email,
    phone: `${profile.phone.countryCode} ${profile.phone.national}`,
    city: `${at.city}, ${at.regionCode || at.region}`,
    website: bareLink(site),
    websiteUrl: site,
    linkedin: bareLink(links.linkedin ?? ""),
    github: bareLink(links.github ?? ""),
  };
};

/** The whole contact line: email, phone, city and every link, joined with dots. */
const contactText = (profile: Profile) => {
  const { email, phone, city } = contactParts(profile);
  return [email, phone, city, ...Object.values(linksOf(profile)).map(bareLink)].join(" \u00b7 ");
};

/** The resume through the template in use. */
export function resumeHtml(profile: Profile, t: Tailored): string {
  return renderTemplate(readFileSync(activeTemplate().resume, "utf8"), resumeView(profile, t));
}

/** The cover letter through the template in use. */
export function coverHtml(profile: Profile, entry: QueueEntry, t: Tailored): string {
  const template = activeTemplate();
  if (!existsSync(template.cover)) throw new Error(`the template ${template.name} has no cover.html`);
  return renderTemplate(readFileSync(template.cover, "utf8"), coverView(profile, entry, t));
}

/**
 * Runs in the page measureLines prints: once the fonts are in, lays the page out at the printed width (the paper less
 * the template's own @page margins), counts the lines every <li> takes, and writes the counts into the page.
 */
const MEASURE_SCRIPT = (paperWidthIn: number) => `<script>
(async () => {
  await document.fonts.ready;
  let left = "0in", right = "0in";
  for (const sheet of document.styleSheets) {
    let rules = [];
    try { rules = [...sheet.cssRules]; } catch { continue; }
    for (const r of rules) if (r instanceof CSSPageRule) { left = r.style.marginLeft || left; right = r.style.marginRight || right; }
  }
  document.documentElement.style.width = "calc(${paperWidthIn}in - " + left + " - " + right + ")";
  const items = [...document.querySelectorAll("li")].map((li) => {
    const range = document.createRange();
    range.selectNodeContents(li);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0).sort((a, b) => a.top - b.top);
    let lines = 0, bottom = -Infinity;
    for (const r of rects) { if (r.top >= bottom - 1) { lines++; bottom = r.bottom; } else bottom = Math.max(bottom, r.bottom); }
    return { text: li.textContent.replace(/\\s+/g, " ").trim(), lines };
  });
  const out = document.createElement("pre");
  out.id = "__jev_lines";
  out.textContent = JSON.stringify(items);
  document.body.append(out);
})();
</script>`;

const Measured = z.array(z.object({ text: z.string(), lines: z.number().int().min(0) }));
export type Measured = z.infer<typeof Measured>;

/**
 * How many lines each list item of a document takes when printed, in page order, with its text. The
 * page is the tool's own HTML; a headless Chrome of its own lays it out and hands the DOM back.
 */
export async function measureLines(html: string, workFile: string): Promise<Measured> {
  const htmlFile = workFile.replace(/\.[a-z]+$/, "") + ".measure.html";
  const script = MEASURE_SCRIPT(DOCUMENTS.paper.width);
  writeFileSync(htmlFile, /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${script}</body>`) : html + script);
  try {
    const { stdout: dom } = await runChrome(htmlFile, [`--virtual-time-budget=${DOCUMENTS.measureBudgetMs}`, "--dump-dom"], "measure the resume");
    const m = /<pre id="__jev_lines">([\s\S]*?)<\/pre>/.exec(dom);
    if (!m?.[1]) throw new Error("Chrome did not lay the resume out in time to measure it");
    const json = m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
    return Measured.parse(JSON.parse(json));
  } finally {
    if (existsSync(htmlFile)) unlinkSync(htmlFile);
  }
}

/** How many pages a PDF holds, from its page objects. Enough to tell one page from two. */
export const pdfPages = (pdf: Buffer) => Math.max(1, (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length);

/**
 * Prints an HTML document to a PDF file and returns its page count. A headless Chrome of its own
 * does the printing: the runner's window cannot print, and nothing else needs installing. The
 * HTML is written next to the PDF while Chrome reads it, then removed.
 */
export async function printPdf(html: string, outFile: string): Promise<number> {
  const htmlFile = outFile.replace(/\.pdf$/, "") + ".html";
  writeFileSync(htmlFile, html);
  if (existsSync(outFile)) unlinkSync(outFile);
  // Chrome writes the PDF and may then linger, so the file is watched and Chrome is stopped once it is whole.
  let lastSize = -1;
  const whole = () => {
    const size = existsSync(outFile) ? statSync(outFile).size : 0;
    const settled = size > 0 && size === lastSize;
    lastSize = size;
    return settled;
  };
  const { stderr } = await runChrome(htmlFile, ["--no-pdf-header-footer", `--print-to-pdf=${outFile}`], "print", whole);
  unlinkSync(htmlFile);
  if (!existsSync(outFile) || statSync(outFile).size === 0) throw new Error(`printing failed${stderr ? `: ${stderr.trim().split("\n").pop()?.slice(0, 160)}` : ""}`);
  return pdfPages(readFileSync(outFile));
}

/**
 * Runs a headless Chrome of its own on one local page, with the flags every run shares, and
 * resolves with what it wrote once it exits, or once `done` (asked every 200 ms) says its work is
 * finished: Chrome may linger after it. It is stopped after DOCUMENTS.printTimeoutMs either way.
 */
function runChrome(htmlFile: string, flags: string[], what: string, done?: () => boolean): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const args = ["--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run", ...flags, `--user-data-dir=${path.join(PATHS.runs, "print-profile")}`, pathToFileURL(htmlFile).href];
    const child = spawn(BROWSER.chromePath, args, { stdio: ["ignore", "pipe", "pipe"], env: childEnv() });
    const out = { stdout: "", stderr: "" };
    let over = false;
    const finish = (fail?: Error) => {
      if (over) return;
      over = true;
      clearInterval(poll);
      clearTimeout(timer);
      child.kill("SIGKILL");
      if (fail) reject(fail);
      else resolve(out);
    };
    const poll = setInterval(() => done?.() && finish(), 200);
    const timer = setTimeout(() => finish(new Error(`Chrome did not ${what} in time`)), DOCUMENTS.printTimeoutMs);
    child.stdout.on("data", (d: Buffer) => (out.stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (out.stderr += d.toString()));
    child.on("error", (e) => finish(new Error(`could not run Chrome to ${what}: ${e.message}`)));
    child.on("close", () => finish());
  });
}
