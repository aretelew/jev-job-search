import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProfileSchema, type Profile } from "../src/profile/schema.js";
import { rolePerBlock, workdayWorkPlan } from "../src/forms/workHistory.js";
import type { DumpedField, PlannedField } from "../src/forms/fields.js";

const example = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));
/** A candidate whose most recent job ended, somewhere other than where they live. */
const ended: Profile = {
  ...example,
  address: { ...example.address, city: "Springfield" },
  experience: [{ company: "Acme Labs", title: "Intern", location: "Chicago, Illinois", start: "2026-06", end: "2026-08", current: false, paid: true, bullets: [] }, ...example.experience],
};
const field = (selector: string, label: string, kind: DumpedField["kind"] = "text"): DumpedField => ({ id: selector, widget: "", selector, kind, name: "", label, hint: "", placeholder: "", required: true, value: "", options: [], accept: "", maxLength: null, autocomplete: "", buttonGroup: false, section: "", });
// The boxes of one Workday work-history block, by the ids the live page gives them (Aerospace Corporation's).
const block = (n: number) => [
  field(`#workExperience-${n}--jobTitle`, "Job Title"),
  field(`#workExperience-${n}--companyName`, "Company"),
  field(`#workExperience-${n}--location`, "Location"),
  field(`#workExperience-${n}--currentlyWorkHere`, "I currently work here", "checkbox"),
  field(`#workExperience-${n}--startDate-dateSectionMonth-input`, "Month"),
  field(`#workExperience-${n}--startDate-dateSectionYear-input`, "Year"),
  field(`#workExperience-${n}--endDate-dateSectionMonth-input`, "Month"),
  field(`#workExperience-${n}--endDate-dateSectionYear-input`, "Year"),
];

describe("a Workday work-history block", () => {
  const fields = [field("#address--city", "City"), ...block(9), ...block(12)];
  const plan = (selector: string) => workdayWorkPlan(fields.find((f) => f.selector === selector) as DumpedField, fields, ended);

  it("is the most recent job: its own location, not where the person lives", () => {
    expect(plan("#workExperience-9--jobTitle")).toMatchObject({ action: "fill", value: "Intern" });
    expect(plan("#workExperience-9--companyName")).toMatchObject({ value: "Acme Labs" });
    expect(plan("#workExperience-9--location")).toMatchObject({ action: "fill", key: "employment_location", value: "Chicago, Illinois" });
  });

  it("has the job's dates, never a degree's, and is unticked as a current job once it ended", () => {
    expect(plan("#workExperience-9--startDate-dateSectionMonth-input")).toMatchObject({ key: "employment_start_date", value: "6" });
    expect(plan("#workExperience-9--startDate-dateSectionYear-input")).toMatchObject({ value: "2026" });
    expect(plan("#workExperience-9--endDate-dateSectionMonth-input")).toMatchObject({ key: "employment_end_date", value: "8" });
    expect(plan("#workExperience-9--currentlyWorkHere")).toMatchObject({ action: "fill", key: "unchecked", value: "false" });
  });

  it("gives a second block the next role, every box of it the same one", () => {
    expect(plan("#workExperience-12--jobTitle")).toMatchObject({ action: "fill", value: "Software Engineer Intern" });
    expect(plan("#workExperience-12--companyName")).toMatchObject({ value: "Example Corp" });
    expect(plan("#workExperience-12--startDate-dateSectionYear-input")).toMatchObject({ value: "2026" });
    expect(plan("#workExperience-12--startDate-dateSectionMonth-input")).toMatchObject({ value: "5" });
  });

  it("leaves a block past the profile's roles, and any other box, to the rest of the plan", () => {
    const three = [...fields, ...block(15)];
    expect(workdayWorkPlan(three.find((f) => f.selector === "#workExperience-15--jobTitle") as DumpedField, three, ended)).toBeNull();
    expect(plan("#address--city")).toBeNull();
  });
});

describe("a work history whose blocks JEV mapped", () => {
  const club = { company: "Robotics Club", title: "Lead", location: "Toronto, ON", start: "2024-09", end: "2025-04", current: false, paid: false, bullets: [] };
  const three: Profile = { ...ended, experience: [club, ...ended.experience] };
  // Three blocks the page's resume reader made, each box mapped to the most recent job, the way JEV maps them.
  const box = (id: string, label: string, key: string, value: string): PlannedField => ({ id, selector: `#${id}`, kind: "text", label, required: true, action: "fill", key, value, optionLabel: null, confidence: 0.7, note: null });
  const plans = [0, 1, 2].flatMap((n) => [box(`t${n}`, "Job Title", "most_recent_title", "Intern"), box(`c${n}`, "Company Name", "most_recent_company", "Acme Labs")]);
  const dumped = plans.map((p) => field(p.selector, p.label));
  const fixed = rolePerBlock(plans, dumped.map((f, i) => ({ ...f, id: plans[i]!.id })), three);

  it("gives each block its own role: the most recent job first, then the rest in the profile's order", () => {
    expect(fixed.map((p) => p.value)).toEqual(["Intern", "Acme Labs", "Lead", "Robotics Club", "Software Engineer Intern", "Example Corp"]);
  });

  it("keeps the role the page's resume reader already put in a block, so its dates and location still match", () => {
    // The page shows the club first, then nothing, then the most recent job.
    const shownAs = ["Robotics Club", "", "acme  labs"];
    const prefilled = dumped.map((f, i) => ({ ...f, id: plans[i]!.id, value: i % 2 ? (shownAs[(i - 1) / 2] as string) : "" }));
    expect(rolePerBlock(plans, prefilled, three).map((p) => p.value)).toEqual(["Lead", "Robotics Club", "Software Engineer Intern", "Example Corp", "Intern", "Acme Labs"]);
  });

  it("leaves a Workday block to the code that answers all of it from one role", () => {
    const workday = [box("w0", "Job Title", "most_recent_title", "Intern"), box("w1", "Job Title", "most_recent_title", "Software Engineer Intern")].map((p, n) => ({ ...p, selector: `#workExperience-${n}--jobTitle` }));
    expect(rolePerBlock(workday, [], three)).toEqual(workday);
  });

  it("sets aside a block the profile has no role for", () => {
    const four = [...plans, box("t3", "Job Title", "most_recent_title", "Intern")];
    expect(rolePerBlock(four, [], three)[6]).toMatchObject({ action: "review", value: null });
  });

  it("leaves a lone most-recent-employer question with the most recent job", () => {
    const lone = [box("e", "Most recent employer", "most_recent_company", "Acme Labs"), box("c", "Company Name", "most_recent_company", "Acme Labs")];
    expect(rolePerBlock(lone, [], three).map((p) => p.value)).toEqual(["Acme Labs", "Acme Labs"]);
  });
});
