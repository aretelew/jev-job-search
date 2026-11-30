import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseReadmeTable } from "../src/sources/githubReadme.js";
import { parseSimplify } from "../src/sources/simplify.js";
import { parseSheetCsv } from "../src/sources/sheetImport.js";
import { findGreenhouseBoard, greenhouseFormFor, greenhouseJobId, greenhouseSlug, slugGuesses } from "../src/sources/ats/greenhouse.js";
import { ashbyJobId, ashbySlug } from "../src/sources/ats/ashby.js";
import { leverJobId, leverSlug } from "../src/sources/ats/lever.js";
import { gemJobId, gemJobs, gemSlug } from "../src/sources/ats/gem.js";
import { fetchSmartRecruitersBoard, smartRecruitersDescription, smartRecruitersJobId, smartRecruitersJobs, smartRecruitersPosting, smartRecruitersSlug } from "../src/sources/ats/smartrecruiters.js";
import { DISCOVER } from "../src/config.js";
import { workableDescription, workableJobId, workableJobs, workableSlug } from "../src/sources/ats/workable.js";
import { bambooDescription, bambooJobs, bambooSlug } from "../src/sources/ats/bamboohr.js";
import { boardsFromJobs } from "../src/sources/companies.js";
import { readerFor } from "../src/sources/ats/readers.js";
import { atsFromUrl, bambooOpening, postingKey } from "../src/jobs/normalize.js";
import { isEarlyCareerTitle } from "../src/discover.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const now = new Date("2026-10-02T12:00:00Z");

describe("README table parser", () => {
  it("reads the badge-link format and skips closed rows", () => {
    const jobs = parseReadmeTable(fixture("canadian-2027.md"), "canadian-2027", now);
    expect(jobs.length).toBeGreaterThan(200);
    expect(jobs.every((j) => !/shields\.io|imgur/.test(j.url))).toBe(true);
    const intact = jobs.find((j) => j.company === "Intact");
    expect(intact?.url).toMatch(/myworkdayjobs\.com/);
    expect(intact?.postedAt).toBe("2026-09-29");
    expect(intact?.terms).toEqual(["Winter 2027"]);
    expect(jobs.some((j) => /Processor Complex Engineer/.test(j.title))).toBe(false);
  });
  it("reads the html-link format with sponsorship flags and carried-over company names", () => {
    const jobs = parseReadmeTable(fixture("vansh-2027.md"), "vansh-2027", now);
    const vertiv = jobs.filter((j) => j.company === "Vertiv");
    expect(vertiv.length).toBe(2);
    expect(vertiv[0]?.sponsorship).toBe("none");
    expect(vertiv[0]?.title).not.toMatch(/🛂/);
    const teledyne = jobs.find((j) => /Teledyne/.test(j.company));
    expect(teledyne?.sponsorship).toBe("citizenship");
    expect(jobs.find((j) => j.company === "Replit")?.ats).toBe("ashby");
    expect(jobs.find((j) => j.company === "Replit")?.url).not.toMatch(/utm_source/);
  });
  it("reads the small Canada list", () => {
    const jobs = parseReadmeTable(fixture("canada-summer-2027.md"), "canada-summer-2027", now);
    expect(jobs.length).toBeGreaterThan(10);
    expect(jobs.find((j) => j.company === "Doordash")?.ats).toBe("greenhouse");
  });
});

describe("Simplify listings parser", () => {
  it("keeps active, visible software rows and maps fields", () => {
    const raw = [
      { category: "Software", company_name: "Acme", title: "SWE Intern", active: true, is_visible: true, terms: ["Summer 2027"], date_posted: 1790899200, url: "https://job-boards.greenhouse.io/acme/jobs/1?utm_source=Simplify", locations: ["Toronto, ON, Canada"], sponsorship: "Offers Sponsorship", degrees: ["Bachelor's"] },
      { category: "Hardware", company_name: "Acme", title: "HW Intern", active: true, date_posted: 1790899200, url: "https://x/2", locations: [] },
      { category: "Software", company_name: "Old", title: "Closed", active: false, date_posted: 1790899200, url: "https://x/3", locations: [] },
    ];
    const jobs = parseSimplify(raw, "simplify-internships");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ company: "Acme", ats: "greenhouse", sponsorship: "offers", postedAt: "2026-10-02", terms: ["Summer 2027"] });
    expect(jobs[0]?.url).not.toMatch(/utm_source/);
  });
});

describe("sheet import", () => {
  it("turns unapplied rows into jobs", () => {
    const csv = 'Company,What They Do,Role / Title,Location,Visa / Work Auth,Job Link,App. Status\r\nStripe,Payments,Software Engineer New Grad,"Toronto, ON",Canada,https://stripe.com/jobs/search?gh_jid=8157838,Not applied\r\nZip,Procurement,SWE,Toronto,Canada,https://jobs.ashbyhq.com/zip/b5242472,Applied\r\n';
    const jobs = parseSheetCsv(csv);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ company: "Stripe", title: "Software Engineer New Grad", ats: "greenhouse", source: "sheet" });
  });
});

describe("ATS url helpers and board discovery", () => {
  it("extracts slugs and ids", () => {
    expect(greenhouseSlug("https://job-boards.greenhouse.io/doordashcanada/jobs/8170944")).toBe("doordashcanada");
    expect(greenhouseJobId("https://job-boards.greenhouse.io/doordashcanada/jobs/8170944")).toBe("8170944");
    expect(greenhouseJobId("https://stripe.com/jobs/search?gh_jid=8157838")).toBe("8157838");
    expect(leverSlug("https://jobs.lever.co/matchgroup/69396299-e587-4063-aef6-0ce2fd66e9ee/apply")).toBe("matchgroup");
    expect(leverJobId("https://jobs.lever.co/matchgroup/69396299-e587-4063-aef6-0ce2fd66e9ee/apply")).toBe("69396299-e587-4063-aef6-0ce2fd66e9ee");
    expect(ashbySlug("https://jobs.ashbyhq.com/Superhuman%20Platform%20Inc/5f1f25ee-709d-4ae0-ada4-d1f243bde89c")).toBe("Superhuman Platform Inc");
    expect(ashbyJobId("https://jobs.ashbyhq.com/cohere/8c035d3d-081d-4c8a-914a-72f4efaad254")).toBe("8c035d3d-081d-4c8a-914a-72f4efaad254");
  });
  it("derives boards from job urls without duplicating seeds", () => {
    const jobs = parseReadmeTable(fixture("canada-summer-2027.md"), "x", now);
    const boards = boardsFromJobs(jobs, [{ ats: "greenhouse", slug: "doordashcanada", company: "DoorDash" }]);
    expect(boards.filter((b) => b.slug === "doordashcanada")).toHaveLength(1);
    expect(boards.some((b) => b.ats === "ashby" && /Superhuman/.test(b.slug))).toBe(true);
  });
});

describe("a Gem board", () => {
  const URL_ = "https://jobs.gem.com/nominal/am9icG9zdDqriogNmq5bb41RdlSlBulk";

  it("knows a Gem posting link, its board and its id", () => {
    expect(atsFromUrl(URL_)).toBe("gem");
    expect(atsFromUrl("https://www.gem.com/careers")).toBe("other");
    expect(gemSlug(URL_)).toBe("nominal");
    expect(gemSlug("https://jobs.gem.com/gem/embed")).toBeNull();
    expect(gemJobId(URL_)).toBe("am9icG9zdDqriogNmq5bb41RdlSlBulk");
    expect(gemJobId("https://jobs.gem.com/nominal")).toBeNull();
  });

  it("reads every posting with its offices, date, team and description", () => {
    const jobs = gemJobs(JSON.parse(fixture("gem-board.json")), "nominal", "Nominal");
    expect(jobs.map((j) => j.title)).toEqual(["Software Engineer - Internship (Summer 2027)", "Software Engineer - Backend", "Mission Dev Engineer - Internship (Summer 2027)"]);
    const intern = jobs[0];
    expect(intern).toMatchObject({ source: "gem:nominal", company: "Nominal", ats: "gem", url: URL_, postedAt: "2026-09-10", category: "Software Engineering", descriptionSource: "api" });
    expect(intern?.locations).toEqual(["New York, United States", "Los Angeles, United States", "Austin, United States"]);
    expect(intern?.description).toMatch(/^About Nominal/);
    expect(jobs.filter((j) => isEarlyCareerTitle(j.title)).map((j) => j.title)).toEqual(["Software Engineer - Internship (Summer 2027)", "Mission Dev Engineer - Internship (Summer 2027)"]);
    expect(gemJobs({ error: "not found" }, "nominal", "Nominal")).toEqual([]);
  });

  it("is polled for a company a list links there, and keeps its postings apart", () => {
    const jobs = gemJobs(JSON.parse(fixture("gem-board.json")), "nominal", "Nominal");
    expect(boardsFromJobs(jobs.slice(0, 1), [])).toEqual([{ ats: "gem", slug: "nominal", company: "Nominal" }]);
    expect(new Set(jobs.map((j) => postingKey(j.url))).size).toBe(3);
  });
});

describe("a SmartRecruiters board", () => {
  const URL_ = "https://jobs.smartrecruiters.com/AJBell1/744000163865709";

  it("knows a SmartRecruiters posting link, its board and its number", () => {
    expect(atsFromUrl(URL_)).toBe("smartrecruiters");
    expect(smartRecruitersSlug(`${URL_}-software-development-degree-apprenticeship`)).toBe("AJBell1");
    expect(smartRecruitersSlug("https://careers.smartrecruiters.com/AJBell1")).toBe("AJBell1");
    expect(smartRecruitersJobId(`${URL_}-software-development-degree-apprenticeship?oga=true`)).toBe("744000163865709");
    // SmartRecruiters' own pages are not a company's board.
    expect(smartRecruitersSlug("https://jobs.smartrecruiters.com/oneclick-ui/company/AJBell1/publication/4ca526a6-9d8f-476a-b8b5-0582162b258d")).toBeNull();
    expect(smartRecruitersJobId("https://jobs.smartrecruiters.com/AJBell1")).toBeNull();
  });

  it("reads every posting with its place, date and function, and leaves the description for later", () => {
    const jobs = smartRecruitersJobs(JSON.parse(fixture("smartrecruiters-board.json")), "AJBell1", "AJ Bell");
    expect(jobs.map((j) => j.title)).toEqual(["Software Development Degree Apprenticeship", "Cyber Security Degree Apprenticeship", "Project Manager"]);
    expect(jobs[0]).toMatchObject({ source: "smartrecruiters:AJBell1", company: "AJ Bell", ats: "smartrecruiters", url: URL_, postedAt: "2026-11-26", category: "Information Technology", locations: ["Manchester, United Kingdom"], description: "", descriptionSource: "none" });
    expect(smartRecruitersJobs({ message: "Company not found" }, "AJBell1", "AJ Bell")).toEqual([]);
  });

  it("reads a posting's description from its own endpoint, section by section", () => {
    const text = smartRecruitersDescription(JSON.parse(fixture("smartrecruiters-posting.json")));
    expect(text).toMatch(/^Job Description\n/);
    expect(text).toMatch(/2027 apprentices/);
    expect(text).not.toMatch(/<p>|&#xa0;/);
    expect(smartRecruitersDescription({})).toBeNull();
  });

  it("reads one posting from its own endpoint, for a link given to apply", () => {
    const job = smartRecruitersPosting(JSON.parse(fixture("smartrecruiters-posting.json")), "AJBell1");
    expect(job).toMatchObject({ company: "AJ Bell", title: "Software Development Degree Apprenticeship", url: URL_, ats: "smartrecruiters", descriptionSource: "api" });
    expect(job?.description).toMatch(/2027 apprentices/);
    expect(smartRecruitersPosting({ message: "not found" }, "AJBell1")).toBeNull();
  });

  it("reads a board page by page, up to its limit", async () => {
    const one = JSON.parse(fixture("smartrecruiters-board.json")) as { content: unknown[] };
    const size = DISCOVER.smartRecruitersPageSize;
    const asked: string[] = [];
    // A board of many full pages: the reading stops at the limit.
    const big = async (url: string) => {
      asked.push(url);
      return { offset: 0, limit: size, totalFound: size * 50, content: Array.from({ length: size }, (_, i) => ({ ...(one.content[0] as object), id: String(744000000000000 + asked.length * size + i) })) };
    };
    const jobs = await fetchSmartRecruitersBoard("AJBell1", "AJ Bell", big);
    expect(asked.length).toBe(DISCOVER.smartRecruitersMaxPages);
    expect(asked[1]).toBe(`https://api.smartrecruiters.com/v1/companies/AJBell1/postings?limit=${size}&offset=${size}`);
    expect(jobs.length).toBe(size * DISCOVER.smartRecruitersMaxPages);
    // A board that fits on one page is read once.
    asked.length = 0;
    expect((await fetchSmartRecruitersBoard("AJBell1", "AJ Bell", async (url) => (asked.push(url), one))).length).toBe(3);
    expect(asked.length).toBe(1);
  });

  it("is polled for a company a list links there, and knows a posting however the link spells it", () => {
    const jobs = smartRecruitersJobs(JSON.parse(fixture("smartrecruiters-board.json")), "AJBell1", "AJ Bell");
    expect(boardsFromJobs(jobs.slice(0, 1), [])).toEqual([{ ats: "smartrecruiters", slug: "AJBell1", company: "AJ Bell" }]);
    expect(new Set(jobs.map((j) => postingKey(j.url))).size).toBe(3);
    // A list links the same posting with the title after its number, or with the company spelled another way.
    expect(postingKey(`${URL_}-software-development-degree-apprenticeship?oga=true`)).toBe(postingKey(URL_));
    expect(postingKey("https://jobs.smartrecruiters.com/ajbell1/744000163865709")).toBe("smartrecruiters:744000163865709");
  });
});

describe("a Workable board", () => {
  const URL_ = "https://apply.workable.com/coldquanta/j/EB77DE8198";

  it("knows a Workable posting link, its account and its code", () => {
    expect(atsFromUrl(URL_)).toBe("workable");
    expect(workableSlug(`${URL_}/apply`)).toBe("coldquanta");
    expect(workableJobId(`${URL_}/apply`)).toBe("EB77DE8198");
    // Workable's own short link names the posting but not the account.
    expect(workableJobId("https://apply.workable.com/j/eb77de8198")).toBe("EB77DE8198");
    expect(workableSlug("https://apply.workable.com/j/EB77DE8198")).toBeNull();
    expect(workableJobId("https://apply.workable.com/coldquanta")).toBeNull();
  });

  it("reads every posting with its places, date and department, and leaves the description for later", () => {
    const jobs = workableJobs(JSON.parse(fixture("workable-board.json")), "coldquanta", "Infleqtion");
    expect(jobs.map((j) => j.title)).toEqual(["Summer 2027 Internship - Quantum Software (QSW)", "Accounts Payable Manager (Finance and Accounting)"]);
    expect(jobs[0]).toMatchObject({ source: "workable:coldquanta", company: "Infleqtion", ats: "workable", url: URL_, postedAt: "2026-10-28", category: "Quantum Computing", locations: ["Chicago, Illinois, United States"], description: "", descriptionSource: "none" });
    // A posting open to remote work says so among its places.
    const board = JSON.parse(fixture("workable-board.json")) as { jobs: Record<string, unknown>[] };
    const remote = workableJobs({ jobs: [{ ...board.jobs[0], telecommuting: true }] }, "coldquanta", "Infleqtion");
    expect(remote[0]?.locations).toEqual(["Chicago, Illinois, United States", "Remote"]);
    expect(workableJobs({ error: "not found" }, "coldquanta", "Infleqtion")).toEqual([]);
  });

  it("reads a posting's description, requirements and benefits from its own endpoint", () => {
    const text = workableDescription(JSON.parse(fixture("workable-posting.json")));
    expect(text).toMatch(/^This internship program is within our Quantum Software/);
    expect(text).toMatch(/\nRequirements\n/);
    expect(text).not.toMatch(/<li>|<p>/);
    expect(workableDescription(null)).toBeNull();
  });

  it("is polled for an account a list links there, and knows a posting however the link spells it", () => {
    const jobs = workableJobs(JSON.parse(fixture("workable-board.json")), "coldquanta", "Infleqtion");
    expect(boardsFromJobs(jobs.slice(0, 1), [])).toEqual([{ ats: "workable", slug: "coldquanta", company: "Infleqtion" }]);
    expect(new Set(jobs.map((j) => postingKey(j.url))).size).toBe(2);
    expect(postingKey("https://apply.workable.com/j/EB77DE8198/apply")).toBe(postingKey(URL_));
  });
});

describe("a BambooHR careers page", () => {
  const URL_ = "https://amii.bamboohr.com/careers/250";

  it("knows a BambooHR opening link, its employer and its number", () => {
    expect(atsFromUrl(URL_)).toBe("bamboohr");
    expect(bambooSlug(URL_)).toBe("amii");
    expect(bambooSlug("https://AMII.bamboohr.com/jobs/view.php?id=250")).toBe("amii");
    expect(bambooOpening(`${URL_}/detail`)).toBe("250");
    expect(bambooOpening("https://amii.bamboohr.com/jobs/view.php?source=x&id=250")).toBe("250");
    // BambooHR's own sites are not an employer's careers page.
    expect(bambooSlug("https://www.bamboohr.com/careers")).toBeNull();
    expect(bambooOpening("https://amii.bamboohr.com/careers")).toBeNull();
  });

  it("reads every opening with its place and department, and leaves the description and date for later", () => {
    const jobs = bambooJobs(JSON.parse(fixture("bamboohr-board.json")), "amii", "Amii");
    expect(jobs.map((j) => j.title)).toEqual(["Research Associate (12 month term)", "Event Manager, Upper Bound", "Product Owner, Startups"]);
    expect(jobs[0]).toMatchObject({ source: "bamboohr:amii", company: "Amii", ats: "bamboohr", url: URL_, postedAt: null, category: "Advanced Technology", locations: ["Edmonton, Alberta"], description: "", descriptionSource: "none" });
    expect(bambooJobs({ result: "nope" }, "amii", "Amii")).toEqual([]);
  });

  it("reads an opening's description from its own endpoint", () => {
    const text = bambooDescription(JSON.parse(fixture("bamboohr-posting.json")));
    expect(text).toMatch(/LLMs/);
    expect(text).not.toMatch(/<p>|<span/);
    expect(bambooDescription({ result: {} })).toBeNull();
  });

  it("is polled for an employer a list links there, and knows an opening however the link spells it", () => {
    const jobs = bambooJobs(JSON.parse(fixture("bamboohr-board.json")), "amii", "Amii");
    expect(boardsFromJobs(jobs.slice(0, 1), [])).toEqual([{ ats: "bamboohr", slug: "amii", company: "Amii" }]);
    expect(new Set(jobs.map((j) => postingKey(j.url))).size).toBe(3);
    expect(postingKey("https://amii.bamboohr.com/jobs/view.php?id=250")).toBe(postingKey(URL_));
    // Two employers may each have an opening 250.
    expect(postingKey("https://other.bamboohr.com/careers/250")).not.toBe(postingKey(URL_));
  });
});

describe("the boards the tool reads", () => {
  it("know their own postings again by link: the board and the posting each link names", () => {
    const boards = [
      { slug: "nominal", jobs: gemJobs(JSON.parse(fixture("gem-board.json")), "nominal", "Nominal") },
      { slug: "AJBell1", jobs: smartRecruitersJobs(JSON.parse(fixture("smartrecruiters-board.json")), "AJBell1", "AJ Bell") },
      { slug: "coldquanta", jobs: workableJobs(JSON.parse(fixture("workable-board.json")), "coldquanta", "Infleqtion") },
      { slug: "amii", jobs: bambooJobs(JSON.parse(fixture("bamboohr-board.json")), "amii", "Amii") },
    ];
    for (const { slug, jobs } of boards) {
      for (const j of jobs) {
        const reader = readerFor(j.ats);
        expect(reader?.slug(j.url)).toBe(slug);
        expect(reader?.jobId(j.url)).toBeTruthy();
      }
    }
    // A board read some other way has no reader here.
    expect(readerFor("workday")).toBeNull();
    expect(readerFor("other")).toBeNull();
  });
});

describe("a careers-page link with only a Greenhouse id", () => {
  it("guesses board names from the employer's name", () => {
    expect(slugGuesses("Amperity")).toEqual(["amperity"]);
    expect(slugGuesses("Total Quality Logistics, Inc.")).toEqual(["totalqualitylogistics", "total-quality-logistics", "total"]);
    expect(slugGuesses("Aptima Inc. (All Jobs)")).toEqual(["aptima"]);
  });
  it("takes a guessed board only when Greenhouse returns that very posting from it", async () => {
    const asked: string[] = [];
    const get = async (url: string) => {
      asked.push(url);
      if (url.includes("/boards/acme-robotics/jobs/42")) return { id: 42 };
      throw new Error("404");
    };
    expect(await findGreenhouseBoard("Acme Robotics", "42", get)).toBe("acme-robotics");
    expect(asked[0]).toBe("https://boards-api.greenhouse.io/v1/boards/acmerobotics/jobs/42");
    expect(await findGreenhouseBoard("Acme Robotics", "42", async () => ({ id: 7 }))).toBeNull();
    expect(await findGreenhouseBoard("Nobody", "42", get)).toBeNull();
  });
  it("opens the board's own form: the board the source names, else the confirmed guess", async () => {
    const viaCareers = { ats: "greenhouse" as const, url: "https://www.acme.com/careers/roles?gh_jid=42", company: "Acme Robotics" };
    const none = async () => Promise.reject(new Error("404"));
    const board = async (url: string) => (url.includes("/boards/acmerobotics/jobs/42") ? { id: 42 } : Promise.reject(new Error("404")));
    expect(await greenhouseFormFor({ ...viaCareers, source: "simplify-newgrad+greenhouse:acme" }, none)).toBe("https://job-boards.greenhouse.io/embed/job_app?for=acme&token=42");
    expect(await greenhouseFormFor({ ...viaCareers, source: "simplify-newgrad" }, board)).toBe("https://job-boards.greenhouse.io/embed/job_app?for=acmerobotics&token=42");
    expect(await greenhouseFormFor({ ...viaCareers, source: "simplify-newgrad" }, none)).toBeNull();
    expect(await greenhouseFormFor({ ats: "lever", url: "https://jobs.lever.co/acme/x", source: "lever:acme", company: "Acme" }, board)).toBeNull();
  });
});

describe("Workday postings", () => {
  it("reads the parts of a posting link, with or without a locale and an apply step", async () => {
    const { workdayParts } = await import("../src/sources/ats/workday.js");
    expect(workdayParts("https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Toronto/Software-Intern_R1")).toEqual({ origin: "https://acme.wd5.myworkdayjobs.com", tenant: "acme", site: "Careers", path: "Toronto/Software-Intern_R1" });
    expect(workdayParts("https://acme.wd5.myworkdayjobs.com/Careers/job/Toronto/Software-Intern_R1/apply/applyManually")?.path).toBe("Toronto/Software-Intern_R1");
    expect(workdayParts("https://acme.wd5.myworkdayjobs.com/Careers")).toBeNull();
    expect(workdayParts("https://boards.greenhouse.io/acme/jobs/1")).toBeNull();
  });

  it("turns Workday's own posting data into a job", async () => {
    const { workdayJob } = await import("../src/sources/ats/workday.js");
    const raw = JSON.parse(readFileSync(new URL("./fixtures/workday-posting.json", import.meta.url), "utf8")) as { jobPostingInfo: Record<string, unknown> };
    const link = "https://altera.wd1.myworkdayjobs.com/altera/job/Toronto-Ontario-Canada/Software-Engineer---Intern_R03193";
    const job = workdayJob(raw, `${link}/apply/applyManually`);
    expect(job).toMatchObject({ title: "Software Engineer - Intern", company: "Altera Semiconductor Technology Canada ULC", ats: "workday", url: link, locations: ["Toronto, Ontario, Canada"], source: "workday:altera", descriptionSource: "api" });
    expect(job?.postedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(job?.description).not.toMatch(/<\/?[a-z]/i);
    // A posting that takes no applications is not a job to queue.
    expect(workdayJob({ ...raw, jobPostingInfo: { ...raw.jobPostingInfo, canApply: "False" } }, link)).toBeNull();
    expect(workdayJob({ nothing: true }, link)).toBeNull();
  });
});

describe("JobsWithPay source", () => {
  it("keeps the company board link, maps the visa flag and skips jobs with no company link", async () => {
    const { parseJobsWithPay, jobsWithPayUrl } = await import("../src/sources/jobswithpay.js");
    const raw = JSON.parse(fixture("jobswithpay-search.json"));
    const { jobs, next } = parseJobsWithPay(raw);
    expect(jobs.length).toBe(raw.jobs.length - 1);
    expect(jobs.every((j) => j.source === "jobswithpay")).toBe(true);
    expect(jobs.every((j) => !/jobswithpay\.com/.test(j.url))).toBe(true);
    expect(jobs.every((j) => j.ats !== "other" || /^https:\/\//.test(j.url))).toBe(true);
    expect(next).toBe(raw.next_cursor);
    const flagged = raw.jobs.find((j: { visa_sponsor?: boolean; apply_url?: string | null }) => j.visa_sponsor && j.apply_url);
    if (flagged) expect(jobs.find((j) => j.title === flagged.title)?.sponsorship).toBe("offers");
    expect(jobsWithPayUrl("t1_2")).toMatch(/level=intern%2Centry/);
    expect(jobsWithPayUrl("t1_2")).toMatch(/cursor=t1_2/);
  });
});
