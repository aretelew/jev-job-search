import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProfileSchema, type Profile } from "../src/profile/schema.js";
import { alternatesFor, gateAnswer, planField, sourceHold, sourcePlan } from "../src/forms/mapForm.js";
import type { DumpedField } from "../src/forms/fields.js";
import type { Job } from "../src/jobs/normalize.js";

const example = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));
/** A candidate who found the job in an online list and names no site. */
const online: Profile = { ...example, preferences: { ...example.preferences, howDidYouHear: "Online job posting" } };
/** The example candidate says they heard of jobs on LinkedIn. */
const linkedin: Profile = { ...example, preferences: { ...example.preferences, howDidYouHear: "LinkedIn" } };

const job: Job = { id: "j", source: "t", company: "Acme", title: "Software Engineer Intern", url: "https://x", ats: "workday", locations: ["Remote"], postedAt: null, terms: [], sponsorship: "unknown", degrees: [], category: null };
const field = (over: Partial<DumpedField>): DumpedField => ({ id: "f0", widget: "", selector: "#x", kind: "text", name: "", label: "", hint: "", placeholder: "", required: false, value: "", options: [], accept: "", maxLength: null, autocomplete: "", buttonGroup: false, section: "", ...over });
const heard = field({ kind: "combobox", label: "How Did You Hear About Us?*", required: true, options: ["Job Board", "Glassdoor", "Employee Referral", "Acme Careers Site", "Other"].map((l) => ({ value: l, label: l })) });
const pick = (choice: string) => ({ type: "choice", choice, confidence: 0.95, probabilities: {} }) as never;

describe("how the candidate heard about the job", () => {
  it("refuses a site, a referral or an event the profile does not give", () => {
    for (const value of ["Glassdoor", "Job Board > Glassdoor", "Employee Referral", "Career Fair", "Social Media > LinkedIn"]) expect(sourceHold(heard, value, online, job)).not.toBeNull();
  });

  it("takes an online posting, the employer's own site, or other", () => {
    for (const value of ["Online job posting", "Job Board", "Job Board > Other", "Other", "Acme Careers Site", "Company Website", "Online Job Board", "Careers Page"]) expect(sourceHold(heard, value, online, job)).toBeNull();
  });

  it("takes the source the profile gives, and only that one", () => {
    expect(sourceHold(heard, "LinkedIn", linkedin, job)).toBeNull();
    expect(sourceHold(heard, "Social Media > LinkedIn", linkedin, job)).toBeNull();
    expect(sourceHold(heard, "Job Board > Glassdoor", linkedin, job)).not.toBeNull();
    // A list's own wording of the same source (NVIDIA's "Linkedin Jobs"), but not another word that starts the same.
    expect(sourceHold(heard, "Job Board > Linkedin Jobs", linkedin, job)).toBeNull();
    expect(sourceHold(heard, "LinkedInfluencers", linkedin, job)).not.toBeNull();
  });

  it("takes a source the person gave for this job, or as a standing answer", () => {
    // A run merges the answers saved for one job into the profile's (forJob in src/run/pipeline.ts).
    const forThisJob: Profile = { ...online, answers: [...online.answers, { question: "How Did You Hear About Us?*", answer: "Glassdoor" }] };
    expect(sourceHold(heard, "Job Board > Glassdoor", forThisJob, job)).toBeNull();
    expect(gateAnswer(heard, "Glassdoor", forThisJob, job)).toBeNull();
    // An answer to another question names no source.
    const elsewhere: Profile = { ...online, answers: [...online.answers, { question: "Favourite site?", answer: "Glassdoor" }] };
    expect(sourceHold(heard, "Glassdoor", elsewhere, job)).not.toBeNull();
    const standing: Profile = { ...online, answers: [...online.answers, { question: "How did you hear about the job?", answer: "Indeed" }] };
    expect(sourceHold(heard, "Indeed", standing, job)).toBeNull();
    expect(sourceHold(heard, "Glassdoor", standing, job)).not.toBeNull();
  });

  it("offers a list without the profile's wording Other, then the sources the person named", () => {
    const rule = { question: "How did you hear about the job?", answer: "Use the actual source of the posting. Do not claim a named source unless it is known." };
    const fallback = { question: "How did you hear about us, when the list offers nothing generic?", answer: "LinkedIn" };
    const withFallback: Profile = { ...online, answers: [...online.answers, rule, fallback] };
    expect(alternatesFor({ key: "how_did_you_hear", kind: "combobox" }, withFallback)).toEqual({ alternates: ["Other", "LinkedIn"] });
    expect(alternatesFor({ key: "how_did_you_hear", kind: "combobox" }, { ...online, answers: [...online.answers, rule] })).toEqual({ alternates: ["Other"] });
    // The value already tried is not offered again.
    expect(alternatesFor({ key: "how_did_you_hear", kind: "combobox", value: "Other" }, withFallback)).toEqual({ alternates: ["LinkedIn"] });
    // Under a heading, the person's source is tried under the same heading first (NVIDIA files it as "Job Board > Linkedin Jobs").
    expect(alternatesFor({ key: "how_did_you_hear", kind: "combobox", value: "Job Board > Other" }, withFallback)).toEqual({ alternates: ["Job Board > LinkedIn", "Other", "LinkedIn"] });
    // A box that takes any text gets the profile's own words.
    expect(alternatesFor({ key: "how_did_you_hear", kind: "text" }, withFallback)).toEqual({});
  });

  it("is answered in code from a list: a choice that names nobody, under a heading its Other", () => {
    const fallback: Profile = { ...online, answers: [...online.answers, { question: "How did you hear about us, when the list offers nothing generic?", answer: "LinkedIn" }] };
    const list = (labels: string[]) => ({ ...heard, options: labels.map((l) => ({ value: l, label: l })) });
    // Two real Workday lists, their first level.
    const motorola = list(["Campus/University", "EMEAInternetJobSites", "Events", "Job Board/Website", "Other", "Social Media"]);
    const signet = list(["Advertising", "Agency", "Internal Associate", "Job Boards", "Open House/Career Fair", "Referral", "Social Media", "United Way"]);
    expect(sourcePlan(motorola, fallback, job)).toMatchObject({ action: "fill", key: "how_did_you_hear", value: "Job Board/Website > Other", confidence: 1 });
    expect(sourcePlan(signet, fallback, job)).toMatchObject({ value: "Job Boards > Other" });
    expect(sourcePlan(list(["Other", "Referral"]), fallback, job)).toMatchObject({ value: "Other" });
    expect(sourcePlan(list(["Acme Careers Site", "Referral"]), fallback, job)).toMatchObject({ value: "Acme Careers Site > Other" });
    // Nothing generic: the source the person named, as the list writes it if it has it.
    expect(sourcePlan(list(["Referral", "Linkedin", "Career Fair"]), fallback, job)).toMatchObject({ value: "Linkedin", note: "the source the person named" });
    expect(sourcePlan(list(["Referral", "Social Media"]), fallback, job)).toMatchObject({ value: "LinkedIn" });
    expect(sourcePlan(list(["Referral", "Linkedin Jobs"]), fallback, job)).toMatchObject({ value: "Linkedin Jobs" });
    // A path under this list's own heading was given for this form, and comes first.
    const forSignet: Profile = { ...fallback, answers: [...fallback.answers, { question: "How Did You Hear About Us?", answer: "Job Boards > Indeed" }] };
    expect(sourcePlan(signet, forSignet, job)).toMatchObject({ value: "Job Boards > Indeed", note: "the source the person named" });
    expect(sourcePlan(motorola, forSignet, job)).toMatchObject({ value: "Job Board/Website > Other" });
    // Each step of a path is a name of its own: a long one (T-Mobile's careers site, under its Website heading) is still a name.
    const tmobile = list(["Ad", "Direct Source", "Employee Referral", "Job Fair or Event", "Other", "Social Media", "Website"]);
    const forTmobile: Profile = { ...fallback, answers: [...fallback.answers, { question: "How did you hear about us?", answer: "Website > Acme Careers Website" }] };
    expect(sourcePlan(tmobile, forTmobile, job)).toMatchObject({ value: "Website > Acme Careers Website", note: "the source the person named" });
    // Nothing generic and nothing named: JEV and the writer, and the person, as before.
    expect(sourcePlan(list(["Referral", "Career Fair"]), online, job)).toBeNull();
    expect(sourcePlan({ ...motorola, kind: "text" }, fallback, job)).toBeNull();
    expect(sourcePlan({ ...list(["Job Board", "Other"]), label: "Which job board do you use most?" }, fallback, job)).toBeNull();
  });

  it("leaves other questions alone", () => {
    expect(sourceHold(field({ label: "Which programming languages do you know?" }), "Glassdoor", online, job)).toBeNull();
    expect(gateAnswer(field({ label: "Current employer" }), "Glassdoor", online, job)).toBeNull();
  });

  it("sends a named source JEV picked to the person instead of the form", () => {
    expect(planField(heard, pick("o1"), online, job)).toMatchObject({ action: "review", value: null });
    expect(planField(heard, pick("o4"), online, job)).toMatchObject({ action: "fill", optionLabel: "Other" });
  });
});
