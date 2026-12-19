/**
 * The blocks of a work history: a job title, a company, where and when, whether the person works
 * there now. Each block speaks of one role of the profile, so every box of it is answered from that
 * role: Workday's blocks by the part each box's id names, other forms' blocks by the label that
 * repeats once per block. Dates and the "current role" box under an employment heading are the most
 * recent job's.
 */
import type { Profile } from "../profile/schema.js";
import { monthName } from "../profile/schema.js";
import { mostRecentJob, workHistory } from "../profile/fieldKeys.js";
import { hasChoosableOptions, planBase, type DumpedField, type PlannedField } from "./fields.js";

export const EMPLOYMENT_NEIGHBOUR = /company|employer|job title|^title$|position|^role$/i;
const SCHOOL_NEIGHBOUR = /school|university|college|degree|discipline|field of study|major/i;
const WORK_DATE_LABEL = /^(start|end)\s*(?:date)?\s*(month|year)?$/i;
const CURRENT_ROLE = /^(current role|current position|i currently work here|currently work here)$/i;

/** Which block a date field sits in, from the nearest field above it that is not itself a date. */
export function sectionOf(previous: DumpedField[]): "education" | "employment" | null {
  for (let i = previous.length - 1; i >= 0; i--) {
    const label = (previous[i] as DumpedField).label.trim();
    if (/^(start|end)\b/i.test(label) || CURRENT_ROLE.test(label)) continue;
    if (EMPLOYMENT_NEIGHBOUR.test(label)) return "employment";
    return SCHOOL_NEIGHBOUR.test(label) ? "education" : null;
  }
  return null;
}

/** A box of a Workday work-history block, named by its id: "#workExperience-9--location", "#workExperience-9--startDate-dateSectionMonth-input". */
const WORKDAY_WORK = /workExperience-(\d+)--([a-zA-Z]+)(?:-dateSection(Month|Year))?/;

/**
 * A Workday work-history block, answered in code by the part each box's id names: title, company,
 * the job's own location, whether the person works there now, and the From and To dates. Its labels
 * ("Location", "Month") cannot tell a job's location from the person's home, or a job's dates from a
 * degree's. The first block is the most recent job and each later one the next role (`workHistory`),
 * so every box of a block speaks of the same role. A block past the profile's roles is JEV's.
 */
export function workdayWorkPlan(f: DumpedField, fields: DumpedField[], profile: Profile): PlannedField | null {
  const m = WORKDAY_WORK.exec(f.selector);
  if (!m) return null;
  const blocks = [...new Set(fields.map((x) => WORKDAY_WORK.exec(x.selector)?.[1]).filter(Boolean))];
  const nth = blocks.indexOf(m[1]);
  const exp = workHistory(profile)[nth];
  if (!exp) return null;
  const [, , part, datePart] = m;
  const base = planBase(f);
  const fill = (key: string, value: string, note: string): PlannedField => ({ ...base, action: "fill", key, value, confidence: 1, note });
  const which = nth === 0 ? "the most recent job" : `role ${nth + 1} of the work history`;
  if (part === "jobTitle") return fill("most_recent_title", exp.title, `${which}, from the profile`);
  if (part === "companyName") return fill("most_recent_company", exp.company, `${which}, from the profile`);
  if (part === "location") return exp.location ? fill("employment_location", exp.location, "where the job was, from the profile") : null;
  // A box the page ticked on its own is unticked: the job has ended.
  if (part === "currentlyWorkHere") return exp.current ? fill("checked", "true", `${which} is a current one`) : fill("unchecked", "false", `${which} has ended`);
  if (part !== "startDate" && part !== "endDate") return null;
  const isStart = part === "startDate";
  const date = /^(\d{4})-(\d{2})/.exec(isStart ? exp.start : exp.end);
  if (!date) return !isStart && exp.current ? { ...base, action: "skip", key: "leave_blank", value: null, confidence: 1, note: "still in this job, no end date" } : null;
  const key = isStart ? "employment_start_date" : "employment_end_date";
  if (datePart === "Year") return fill(key, date[1] as string, "work history date from the profile");
  if (datePart === "Month") return fill(key, String(parseInt(date[2] as string, 10)), "work history date from the profile");
  return null;
}

const ROLE_PART: Record<string, "title" | "company"> = { most_recent_title: "title", most_recent_company: "company" };

/**
 * A work history with several blocks asks the same "Job Title" and "Company Name" once per block,
 * and each one maps to the most recent job. Only a label that repeats is a block: "Most recent
 * employer" asked once keeps the most recent job. Each block gets a role of its own, so no two
 * blocks name the same job:
 *
 * - a block whose company box the page already shows as one of the profile's roles (a resume reader
 *   filled it) keeps that role, because the page's other boxes in the block (dates, location) speak
 *   of it too;
 * - every other block takes the next role of `workHistory` not yet given.
 *
 * A block past the profile's roles, or a box that takes an option, is set aside. A Workday block is
 * left alone: `workdayWorkPlan` answers every box of it from one role. Plans in the form's order go
 * in, and come out in the same order.
 */
export function rolePerBlock(plans: PlannedField[], fields: DumpedField[], profile: Profile): PlannedField[] {
  const roles = workHistory(profile);
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const groupOf = (p: PlannedField) => `${p.key}|${norm(p.label)}`;
  // The nth box of each repeated label is in block n.
  const blockOf = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const p of plans) {
    if (!ROLE_PART[p.key] || WORKDAY_WORK.test(p.selector)) continue;
    const n = counts.get(groupOf(p)) ?? 0;
    counts.set(groupOf(p), n + 1);
    blockOf.set(p.id, n);
  }
  const inBlock = (p: PlannedField) => blockOf.has(p.id) && (counts.get(groupOf(p)) ?? 0) >= 2;
  const blocks = Math.max(0, ...plans.filter(inBlock).map((p) => (blockOf.get(p.id) as number) + 1));
  if (!blocks) return plans;
  // What the page shows in each block's company box, before anything is filled.
  const shown = (n: number) => plans.filter((p) => inBlock(p) && blockOf.get(p.id) === n && ROLE_PART[p.key] === "company").map((p) => norm(fields.find((f) => f.id === p.id)?.value ?? "")).filter(Boolean);
  const roleOf: (Profile["experience"][number] | undefined)[] = Array.from({ length: blocks }, (_, n) => roles.find((r) => shown(n).includes(norm(r.company))));
  // A role the page shows in two blocks belongs to the first; the second takes a free one.
  roleOf.forEach((r, n) => { if (r && roleOf.indexOf(r) !== n) roleOf[n] = undefined; });
  const free = roles.filter((r) => !roleOf.includes(r));
  for (let n = 0; n < blocks; n++) roleOf[n] ??= free.shift();
  return plans.map((p) => {
    const part = ROLE_PART[p.key];
    if (!part || !inBlock(p) || p.action !== "fill") return p;
    const n = blockOf.get(p.id) as number;
    const role = roleOf[n];
    const f = fields.find((x) => x.id === p.id);
    if (!role || (f && hasChoosableOptions(f))) {
      return { ...p, action: "review", value: null, optionLabel: null, note: role ? "a work history block whose role is picked from a list" : `work history block ${n + 1}, and the profile lists ${roles.length} role${roles.length === 1 ? "" : "s"}` };
    }
    return { ...p, value: role[part], confidence: 1, note: `work history block ${n + 1}: ${role === roles[0] ? "the most recent job" : `role ${roles.indexOf(role) + 1}`}, from the profile` };
  });
}

/**
 * Dates and the "current role" box of a work-history block are facts about the most recent job
 * in the profile, so they are resolved in code. Returns null when the field is not one of these.
 */
export function employmentDatePlan(f: DumpedField, previous: DumpedField[], profile: Profile): PlannedField | null {
  const exp = mostRecentJob(profile);
  if (!exp || sectionOf(previous) !== "employment") return null;
  const label = f.label.trim();
  const base = planBase(f);
  if (f.kind === "checkbox" && CURRENT_ROLE.test(label)) {
    return exp.current
      ? { ...base, action: "fill", key: "checked", value: "true", confidence: 1, note: "the most recent job is the current one" }
      : { ...base, action: "skip", key: "unchecked", value: null, confidence: 1, note: "the most recent job has ended" };
  }
  const m = WORK_DATE_LABEL.exec(label);
  if (!m) return null;
  const isStart = /^start/i.test(m[1] as string);
  const date = /^(\d{4})-(\d{2})/.exec(isStart ? exp.start : exp.end);
  if (!date) return isStart || !exp.current ? null : { ...base, action: "skip", key: "leave_blank", value: null, confidence: 1, note: "still in this job, no end date" };
  const year = date[1] as string;
  const month = parseInt(date[2] as string, 10);
  const labels = f.options.map((o) => o.label.trim());
  const part = (m[2]?.toLowerCase() as "month" | "year" | undefined) ?? (labels.filter((l) => /^(19|20)\d\d$/.test(l)).length >= 2 ? "year" : labels.length ? "month" : undefined);
  const key = isStart ? "employment_start_date" : "employment_end_date";
  const note = "work history date from the profile";
  if ((f.kind === "select" || f.kind === "combobox") && f.options.length) {
    const name = monthName(month).toLowerCase();
    const opt = part === "year"
      ? f.options.find((o) => o.label.trim() === year || o.value === year)
      : f.options.find((o) => o.label.trim().toLowerCase().startsWith(name.slice(0, 3)) || o.label.trim() === String(month) || o.label.trim() === String(month).padStart(2, "0") || o.value === String(month));
    if (!opt) return { ...base, action: "review", key, value: null, confidence: 0.4, note: `work history ${isStart ? "start" : "end"} date, no matching option for ${monthName(month)} ${year}` };
    return { ...base, action: "fill", key, value: f.kind === "select" ? opt.value : opt.label, optionLabel: opt.label, confidence: 1, note };
  }
  if (part === "year" && (f.kind === "text" || f.kind === "number")) return { ...base, action: "fill", key, value: year, confidence: 1, note };
  return null;
}
