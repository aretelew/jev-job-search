import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOCUMENTS } from "../src/config.js";
import { conformShape, droppedNames, fitLayout, misfits, ownResume, type Misfit } from "../src/documents/layout.js";
import type { Measured } from "../src/documents/render.js";
import type { Tailored } from "../src/documents/tailor.js";
import { ProfileSchema } from "../src/profile/schema.js";

const example = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));
// Two bullets to a job and one to a project, of lengths that take one and two lines on the stand-in page below.
const profile = {
  ...example,
  experience: [{ ...example.experience[0]!, bullets: ["Shipped a feature used by many people.", "Kept the release pipeline green for a year, and wrote the guide new people read first."] }],
  projects: [{ ...example.projects[0]!, bullets: ["Built and launched an iOS app."] }],
};
const own = ownResume(profile, { headline: "h", summary: "s" });

// A stand-in for the printed page: 50 characters to a line, the bullets, then the skills line.
const WIDTH = 50;
const linesOf = (s: string) => Math.max(1, Math.ceil(s.length / WIDTH));
const measure = async (t: Tailored): Promise<Measured> => [
  ...[...t.experience, ...t.projects].flatMap((e) => e.bullets.map((b) => ({ text: b, lines: linesOf(b) }))),
  { text: `Technologies: ${t.skills.join(", ")}`, lines: linesOf(`Technologies: ${t.skills.join(", ")}`) },
];
const draft = (bullets: string[], project: string, skills = own.skills): Tailored => ({ ...own, skills, experience: [{ ...own.experience[0]!, bullets }], projects: [{ ...own.projects[0]!, bullets: [project] }] });

describe("a resume kept in the person's own layout", () => {
  it("puts a draft in the profile's shape: its entries, its names, its bullet counts", () => {
    const t = conformShape({ ...own, experience: [{ company: own.experience[0]!.company, title: "Chief", bullets: ["Only one bullet came back from the writer."] }], projects: [] }, profile);
    expect(t.experience[0]!.title).toBe(profile.experience[0]!.title);
    expect(t.experience[0]!.bullets).toEqual(["Only one bullet came back from the writer.", profile.experience[0]!.bullets[1]]);
    expect(t.projects[0]!.bullets).toEqual(profile.projects[0]!.bullets);
  });

  it("names the bullets that take more or fewer lines than the person's own in their place", async () => {
    const t = draft(["A one-line bullet that now runs well past the fifty characters of a line.", "Short now."], "Built and launched an iOS app.");
    const off = misfits(t, own, await measure(own), await measure(t));
    expect(off.bullets.map((m) => [m.bullet, m.linesWanted, m.linesNow])).toEqual([[0, 1, 2], [1, 2, 1]]);
    expect(off.otherLonger).toBe(false);
  });

  it("sends the bullets that do not fit back to the writer, and puts a bullet that still does not fit back in the person's words", async () => {
    const asked: Misfit[][] = [];
    const t = draft(["A one-line bullet that now runs well past the fifty characters of a line.", "Kept the release pipeline green for a year and wrote the onboarding guide people read."], "Launched an iOS app, then kept on adding to it for months after.");
    const { tailored, kept } = await fitLayout(t, profile, {
      measure,
      // The writer fixes the job's bullet and never manages the project's.
      rewrite: async (d, off) => {
        asked.push(off);
        return { ...d, experience: [{ ...d.experience[0]!, bullets: ["Shipped a feature many people used.", d.experience[0]!.bullets[1]!] }] };
      },
      supported: () => true,
    });
    expect(asked).toHaveLength(DOCUMENTS.layoutRounds);
    expect(tailored.experience[0]!.bullets).toEqual(["Shipped a feature many people used.", t.experience[0]!.bullets[1]]);
    expect(tailored.projects[0]!.bullets).toEqual(profile.projects[0]!.bullets);
    expect(kept).toBe(1);
  });

  it("never takes a rewritten bullet whose claims are not its own entry's", async () => {
    const t = draft(["A one-line bullet that now runs well past the fifty characters of a line.", profile.experience[0]!.bullets[1]!], profile.projects[0]!.bullets[0]!);
    const { tailored } = await fitLayout(t, profile, {
      measure,
      rewrite: async (d) => ({ ...d, experience: [{ ...d.experience[0]!, bullets: ["Shipped it with Kubernetes.", d.experience[0]!.bullets[1]!] }] }),
      supported: (_, text) => !text.includes("Kubernetes"),
    });
    expect(tailored.experience[0]!.bullets[0]).toBe(profile.experience[0]!.bullets[0]);
  });

  it("cuts skills from the end of a skills line that runs longer than the person's own", async () => {
    const t = draft([...profile.experience[0]!.bullets], profile.projects[0]!.bullets[0]!, [...own.skills, "Kubernetes", "Terraform", "Postgres", "Elasticsearch"]);
    const { tailored } = await fitLayout(t, profile, { measure, rewrite: async (d) => d, supported: () => true });
    expect(linesOf(`Technologies: ${tailored.skills.join(", ")}`)).toBeLessThanOrEqual(linesOf(`Technologies: ${own.skills.join(", ")}`));
    expect(tailored.skills.length).toBeLessThan(t.skills.length);
    expect(tailored.skills.slice(0, 3)).toEqual(own.skills.slice(0, 3));
  });

  it("finds the names and numbers a rewrite left out of the person's bullet", () => {
    expect(droppedNames("Built a review bot run by GitHub Actions on 50+ repos", "Built a bot that reviews code in every repo")).toEqual(["GitHub", "Actions", "50+"]);
    expect(droppedNames("Built a review bot run by GitHub Actions on 50+ repos", "Automated reviews on 50+ repos with GitHub Actions")).toEqual([]);
  });

  it("sends back a bullet that fits but left out a name, and takes the rewrite that puts it back", async () => {
    const p = { ...profile, projects: [{ ...profile.projects[0]!, bullets: ["Built and launched an iOS app in Swift."] }] };
    const mine = ownResume(p, { headline: "h", summary: "s" });
    const asked: Misfit[][] = [];
    const t: Tailored = { ...mine, projects: [{ ...mine.projects[0]!, bullets: ["Designed and shipped a phone app."] }] };
    const { tailored } = await fitLayout(t, p, {
      measure,
      rewrite: async (d, off) => {
        asked.push(off);
        return { ...d, projects: [{ ...d.projects[0]!, bullets: ["Designed and shipped a Swift phone app."] }] };
      },
      supported: () => true,
    });
    expect(asked[0]!.map((m) => m.keep)).toEqual([["Swift"]]);
    expect(tailored.projects[0]!.bullets[0]).toBe("Designed and shipped a Swift phone app.");
  });

  it("puts a bullet that a later rewrite pushed off its lines back to its last version that fit", async () => {
    const p = { ...profile, projects: [{ ...profile.projects[0]!, bullets: ["Built and launched an iOS app in Swift."] }] };
    const mine = ownResume(p, { headline: "h", summary: "s" });
    const t: Tailored = { ...mine, projects: [{ ...mine.projects[0]!, bullets: ["Designed and shipped a phone app."] }] };
    const { tailored, kept } = await fitLayout(t, p, {
      measure,
      rewrite: async (d) => ({ ...d, projects: [{ ...d.projects[0]!, bullets: ["Designed and shipped a Swift phone app that runs on far more lines than its place allows."] }] }),
      supported: () => true,
    });
    expect(tailored.projects[0]!.bullets[0]).toBe("Designed and shipped a phone app.");
    expect(kept).toBe(0);
  });

  it("refuses a template that does not print each bullet as a list item", () => {
    expect(() => misfits(own, own, [{ text: "x", lines: 1 }], [])).toThrow(/list item/);
  });
});
