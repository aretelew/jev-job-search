import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DOCUMENTS } from "../src/config.js";
import { ProfileSchema } from "../src/profile/schema.js";
import { bulletClaims, machineTells, shapedFor, systemFor, Tailored, resumeMarkdown, trimOnce, unsupportedClaims } from "../src/documents/tailor.js";
import { coverHtml, escapeHtml, pdfPages, resumeHtml, resumeView } from "../src/documents/render.js";

// The page renders through the stock template whatever template the person chose for their own runs.
vi.mock("../src/documents/templates.js", async (load) => {
  const real = await load<typeof import("../src/documents/templates.js")>();
  return { ...real, activeTemplate: () => real.listTemplates().find((t) => t.shipped && t.name === "default")! };
});
import { fileBoxWants } from "../src/forms/mapForm.js";

const profile = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../data/profile.example.json", import.meta.url), "utf8")));
const first = profile.experience[0]!;
const project = profile.projects[0]!;

const draft = (): Tailored =>
  Tailored.parse({
    headline: "Software Engineer Intern",
    summary: `${profile.summary.slice(0, 120)}. Built for this role.`,
    skills: [profile.skills.languages[0], profile.skills.frameworks[0], profile.skills.tools[0]],
    experience: [{ company: first.company, title: first.title, bullets: [first.bullets[0]] }],
    projects: project ? [{ name: project.name, bullets: [project.bullets[0], project.bullets[0]] }] : [],
    coverLetter: { greeting: "Dear Hiring Team,", paragraphs: ["Acme Robotics builds warehouse robots, and the Software Engineer Intern role is the one I want.", `${first.bullets[0]} That is the work I want to keep doing.`], closing: "Sincerely," },
  });

describe("the truth gate on a tailored draft", () => {
  it("passes a draft made only of the profile's own words", () => {
    expect(unsupportedClaims(draft(), profile, "Acme Robotics Software Engineer Intern warehouse robots")).toEqual([]);
  });
  it("names a number, a tool and a job the profile does not hold", () => {
    const t = draft();
    t.summary = "Cut latency by 97% with Kubernetes at Globex.";
    t.experience.push({ company: "Globex", title: "Engineer", bullets: ["Ran the Kubernetes cluster for 400 services."] });
    const claims = unsupportedClaims(t, profile, "");
    expect(claims).toContain("97%");
    expect(claims).toContain("Kubernetes");
    expect(claims).toContain("job at Globex");
    expect(claims).toContain("400");
  });
  it("lets the cover letter name the company and the posting's words, and nothing else", () => {
    const t = draft();
    t.coverLetter!.paragraphs[0] = "Acme Robotics builds warehouse robots, and I would bring Terraform to it.";
    const claims = unsupportedClaims(t, profile, "Acme Robotics warehouse robots");
    expect(claims).toEqual(["Terraform"]);
  });
  it("knows a plural, a thousands separator and a phrase made of the profile's own words", () => {
    const t = draft();
    t.skills.push(`${profile.skills.frameworks[0]}s`);
    t.summary = `Wrote ${first.bullets[0]} Reached 18,000+ people.`;
    const rich = { ...profile, facts: [...profile.facts, "Reached 18,000 people with it."] };
    expect(unsupportedClaims(t, rich, "Acme Robotics warehouse robots")).toEqual([]);
  });
  it("holds a bullet to its own job or project", () => {
    const rich = { ...profile, projects: [{ ...project, bullets: ["Built and launched an iOS app with Docker."] }] };
    expect(bulletClaims(rich, "Ran the build in Docker.", rich.experience[0])).toEqual(["Docker"]);
    expect(bulletClaims(rich, "Ran the build in Docker.", rich.projects[0])).toEqual([]);
    const t = draft();
    t.experience[0]!.bullets = ["Shipped a feature with Docker."];
    expect(unsupportedClaims(t, rich, "Docker")).toContain("Docker");
  });
  it("refuses a skill the profile does not list", () => {
    const t = draft();
    t.skills.push("Rust");
    expect(unsupportedClaims(t, profile, "")).toContain("Rust");
  });
});

describe("a cover letter that reads as machine-written", () => {
  it("names the stock phrases, the dash and the long sentence, and passes plain writing", () => {
    const t = draft();
    expect(machineTells(t)).toEqual([]);
    t.coverLetter!.paragraphs[0] = "I am excited to apply, and my background aligns with your mission \u2014 truly.";
    const tells = machineTells(t);
    expect(tells).toContain('the phrase "i am excited"');
    expect(tells).toContain('the phrase "aligns with"');
    expect(tells).toContain("a dash used as punctuation");
    t.coverLetter!.paragraphs[0] = Array.from({ length: 40 }, () => "word").join(" ") + ".";
    expect(machineTells(t).some((x) => x.includes("sentence(s) over"))).toBe(true);
  });
});

describe("trimming a resume that runs long", () => {
  it("drops the last project bullet first, then a job bullet, then gives up", () => {
    const t = draft();
    const once = trimOnce(t)!;
    expect(once.projects[0]!.bullets).toHaveLength(1);
    const twice = trimOnce(once);
    expect(twice).toBeNull();
  });
});

describe("how far a tailored resume moves from the candidate's own", () => {
  const long = (): Tailored => {
    const t = draft();
    const bullets = Array.from({ length: DOCUMENTS.maxBullets + 2 }, (_, i) => `${first.bullets[0]} (${i})`);
    return { ...t, experience: [{ ...t.experience[0]!, bullets }] };
  };
  it("cuts each entry to the bullet limit when it rewrites, and keeps every bullet for light edits", () => {
    expect(shapedFor("rewrite", long(), profile).experience[0]!.bullets).toHaveLength(DOCUMENTS.maxBullets);
    expect(shapedFor("light", long(), profile).experience[0]!.bullets).toHaveLength(DOCUMENTS.maxBullets + 2);
  });
  it("keeps the profile's entries and bullet counts in the person's layout, and their words where a bullet claims too much", () => {
    const t = long();
    t.experience[0]!.bullets = ["Shipped a feature many people used every week.", "An extra bullet the profile does not have."];
    t.projects = [{ name: project.name, bullets: ["Built and launched an iOS app with Docker and 40 testers."] }];
    const shaped = shapedFor("same_layout", t, profile);
    expect(shaped.experience.map((e) => e.bullets.length)).toEqual(profile.experience.map((e) => e.bullets.length));
    expect(shaped.experience[0]!.bullets[0]).toBe("Shipped a feature many people used every week.");
    // Docker is a skill of the profile, but not of this project, and nothing in the profile says 40.
    expect(shaped.projects[0]!.bullets).toEqual(project.bullets);
  });
  it("tells the writer to keep each bullet's place and length in the person's layout", () => {
    expect(systemFor("same_layout")).toContain("exactly as many bullets as the job has");
    expect(systemFor("same_layout")).toContain("keeps its length");
    expect(systemFor("same_layout")).toContain("need not keep a single phrase");
    expect(systemFor("same_layout")).toContain("Never open with Used");
    expect(systemFor("same_layout")).not.toContain("Bullets are the candidate's own bullets");
    expect(systemFor("light")).toContain("Bullets are the candidate's own bullets");
  });
  it("tells the writer to keep every job, project and bullet only for light edits", () => {
    expect(systemFor("light")).toContain("with every one of its bullets");
    expect(systemFor("light")).not.toContain(`at most ${DOCUMENTS.maxBullets} to an entry`);
    expect(systemFor("rewrite")).toContain(`at most ${DOCUMENTS.maxBullets} to an entry`);
  });
  it("is a rewrite unless the profile says light", () => {
    expect(profile.preferences.resumeEdits).toBe("rewrite");
  });
});

describe("rendering", () => {
  it("offers a template the contact line in pieces, the dates in words and the project's link", () => {
    const view = resumeView(profile, draft()) as Record<string, unknown> & { experience: Record<string, unknown>[]; projects: Record<string, unknown>[]; education: Record<string, unknown>[] };
    expect(view.email).toBe(profile.email);
    expect(view.experience[0]!.start).toMatch(/^[A-Z][a-z]+ \d{4}$/);
    expect(view.experience[0]!.end).toMatch(/^([A-Z][a-z]+ \d{4}|Present)$/);
    if (project?.link) expect(view.projects[0]!.url).toBe(project.link);
    expect(view.education[0]!.grad).toMatch(/^[A-Z][a-z]+ \d{4}$/);
  });
  it("escapes what it prints and keeps the profile's dates", () => {
    const t = draft();
    t.headline = "<b>Intern</b> & more";
    const html = resumeHtml(profile, t);
    expect(html).toContain("&lt;b&gt;Intern&lt;/b&gt; &amp; more");
    expect(html).toContain("May 2026");
    expect(html).toContain(profile.email);
    expect(resumeMarkdown(profile, t)).toContain(`**${first.title}**, ${first.company}`);
  });
  it("prints the cover letter with the company and the closing", () => {
    const entry = { job: { id: "x", company: "Acme Robotics", title: "Software Engineer Intern" } } as never;
    const html = coverHtml(profile, entry, draft());
    expect(html).toContain("Acme Robotics");
    expect(html).toContain("Sincerely,");
    const name = `${profile.name.first} ${profile.name.last}`;
    const t = draft();
    t.coverLetter!.closing = `Thanks for your time, ${name}`;
    expect(coverHtml(profile, entry, t)).toContain(`Thanks for your time,<br>${name}`);
  });
  it("counts pages in a PDF", () => {
    expect(pdfPages(Buffer.from("%PDF-1.4 1 0 obj << /Type /Pages /Kids [] >> 2 0 obj << /Type /Page >> 3 0 obj << /Type /Page >>"))).toBe(2);
    expect(escapeHtml("a<b")).toBe("a&lt;b");
  });
});

describe("a cover letter box", () => {
  it("is told from the resume box and other files", () => {
    const box = (label: string) => ({ label, name: "", hint: "", selector: "#x" });
    expect(fileBoxWants(box("Cover Letter (Attach)"))).toBe("cover");
    expect(fileBoxWants(box("Resume/CV"))).toBe("resume");
    expect(fileBoxWants(box("Portfolio"))).toBe("other");
  });
});
