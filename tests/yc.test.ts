import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ashbyCandidates, ashbyWebsite, boardLinksIn, careersLinkIn, fetchYcBoards, parseYcCompany, parseYcListing,
  resolveYcCompany, siteDomain, type Get,
} from "../src/sources/yc.js";
import { DISCOVER } from "../src/config.js";

const sample = JSON.parse(readFileSync(new URL("./fixtures/yc-sample.json", import.meta.url), "utf8")) as Record<string, string>;
const page = (name: string) => sample[name] as string;

/** A web of pages held in memory: a link it does not hold could not be read. */
const web = (pages: Record<string, string>): Get & { asked: string[] } => {
  const asked: string[] = [];
  const get: Get = async (url) => {
    asked.push(url);
    return pages[url] ?? null;
  };
  return Object.assign(get, { asked });
};

/** A board cache held in memory. */
const memoryStore = () => {
  const m = new Map<string, unknown>();
  return { get: (k: string) => m.get(k), set: (k: string, v: unknown) => void m.set(k, v), save: () => {}, m };
};

describe("YC pages", () => {
  it("reads the companies a listing shows, once each", () => {
    expect(parseYcListing(page("listing"))).toEqual(["zip", "firecrawl"]);
  });
  it("reads a company's website from its page", () => {
    expect(parseYcCompany(page("companyPage"))).toEqual({ slug: "metriport", name: "Metriport", website: "https://metriport.com/" });
  });
  it("finds nothing on a page that carries no data", () => {
    expect(parseYcListing("<html><body>Not found</body></html>")).toEqual([]);
    expect(parseYcCompany('<div data-page="{not json"></div>')).toBeNull();
  });
});

describe("finding a YC company's board", () => {
  it("takes a board its careers page embeds", () => {
    expect(boardLinksIn(page("postscriptCareers"), "Postscript")).toEqual([{ ats: "greenhouse", slug: "postscript", company: "Postscript" }]);
  });
  it("reads a board a careers page embeds in a frame, and not the embed script's own", () => {
    expect(boardLinksIn(page("forageCareers"), "Forage")).toEqual([{ ats: "gem", slug: "-joinforage", company: "Forage" }]);
  });
  it("reads every board kind the tool polls, and ignores Work at a Startup", () => {
    const html = `<a href="https://jobs.ashbyhq.com/acme">Jobs</a><a href="https://jobs.lever.co/acme/">Lever</a>
      <a href="https://apply.workable.com/acme/">W</a><a href="https://jobs.gem.com/acme">G</a>
      <a href="https://www.workatastartup.com/companies/acme">YC</a>`;
    const kinds = boardLinksIn(html, "Acme").map((b) => `${b.ats}:${b.slug}`);
    expect(kinds).toEqual(expect.arrayContaining(["ashby:acme", "lever:acme", "workable:acme", "gem:acme"]));
    expect(kinds.some((k) => /workatastartup/.test(k))).toBe(false);
  });
  it("finds a careers link on the company's own site only", () => {
    expect(careersLinkIn('<a href="https://other.com/careers">x</a><a href="/company/careers">Careers</a>', "https://www.acme.com")).toBe("https://www.acme.com/company/careers");
    expect(careersLinkIn('<a href="https://www.ycombinator.com/companies/acme/jobs">Jobs</a>', "https://acme.com")).toBeNull();
  });
  it("reads the website an Ashby board names", () => {
    expect(ashbyWebsite(page("ashbyMetriport"))).toBe("https://metriport.com");
    expect(ashbyWebsite("<html></html>")).toBeNull();
  });
  it("compares sites by host, without www", () => {
    expect(siteDomain("https://www.Vori.com/")).toBe("vori.com");
    expect(siteDomain("ziphq.com")).toBe("ziphq.com");
    expect(siteDomain("")).toBe("");
  });
  it("guesses Ashby names from the YC slug, the name and the site", () => {
    expect(ashbyCandidates({ slug: "david-ai", name: "David AI", website: "https://www.withdavid.ai/" })).toEqual(["david-ai", "davidai", "david", "withdavid"]);
  });

  it("takes the board the company's careers page links", async () => {
    const get = web({ "https://postscript.io": '<a href="/careers">Careers</a>', "https://postscript.io/careers": page("postscriptCareers") });
    expect(await resolveYcCompany({ slug: "postscript", name: "Postscript", website: "https://postscript.io" }, get)).toEqual([
      { ats: "greenhouse", slug: "postscript", company: "Postscript" },
    ]);
    expect(get.asked.some((u) => u.includes("ashbyhq"))).toBe(false);
  });
  it("takes an Ashby board only when Ashby names the same website", async () => {
    const get = web({ "https://metriport.com/": "<html>no links</html>", "https://jobs.ashbyhq.com/metriport": page("ashbyMetriport") });
    const co = parseYcCompany(page("companyPage"))!;
    expect(await resolveYcCompany(co, get)).toEqual([{ ats: "ashby", slug: "metriport", company: "Metriport" }]);
  });
  it("refuses an Ashby board of another company with the same name", async () => {
    // jobs.ashbyhq.com/vector belongs to withvector.com, not to the YC company Vector at vector.co.
    const get = web({ "https://vector.co": "<html></html>", "https://jobs.ashbyhq.com/vector": page("ashbyVector") });
    expect(await resolveYcCompany({ slug: "vector", name: "Vector", website: "https://vector.co" }, get)).toEqual([]);
  });
  it("leaves out a company whose jobs are only on Work at a Startup", async () => {
    const get = web({ "https://aviator.co": '<a href="/jobs">Jobs</a>', "https://aviator.co/jobs": '<a href="https://www.workatastartup.com/companies/aviator">Apply</a>' });
    expect(await resolveYcCompany({ slug: "aviator", name: "Aviator", website: "https://aviator.co" }, get)).toEqual([]);
  });
  it("does not decide anything about a company whose site could not be read", async () => {
    expect(await resolveYcCompany({ slug: "down", name: "Down", website: "https://down.example" }, web({}))).toBeNull();
  });
  it("does not take a page that links many companies' boards", async () => {
    const many = Array.from({ length: DISCOVER.yc.maxBoardsPerSite + 1 }, (_, i) => `<a href="https://jobs.ashbyhq.com/co${i}">x</a>`).join("");
    const get = web({ "https://portfolio.vc": many });
    expect(await resolveYcCompany({ slug: "portfolio", name: "Portfolio", website: "https://portfolio.vc" }, get)).toEqual([]);
  });
});

describe("fetchYcBoards", () => {
  const listing = `${DISCOVER.yc.site}${DISCOVER.yc.listings[0]}`;
  const pages = {
    [listing]: page("listing"),
    [`${DISCOVER.yc.site}/companies/zip`]: '<div data-page="{&quot;props&quot;:{&quot;company&quot;:{&quot;slug&quot;:&quot;zip&quot;,&quot;name&quot;:&quot;Zip&quot;,&quot;website&quot;:&quot;https://ziphq.com/&quot;}}}"></div>',
    "https://ziphq.com/": '<a href="https://jobs.ashbyhq.com/zip">Careers</a>',
    // Firecrawl's page cannot be read this time.
  };

  it("finds the boards, remembers them, and looks up again only what it could not read", async () => {
    const store = memoryStore();
    const get = web(pages);
    const now = Date.parse("2026-11-29T12:00:00Z");
    expect(await fetchYcBoards({ get, store, now })).toEqual([{ ats: "ashby", slug: "zip", company: "Zip" }]);
    expect([...store.m.keys()]).toEqual(["zip"]);

    const again = web(pages);
    expect(await fetchYcBoards({ get: again, store, now: now + 60_000 })).toEqual([{ ats: "ashby", slug: "zip", company: "Zip" }]);
    expect(again.asked.filter((u) => u.endsWith("/companies/zip"))).toEqual([]);
    expect(again.asked.filter((u) => u.endsWith("/companies/firecrawl"))).toHaveLength(1);
  });
  it("looks a company up again once what was found is a week old", async () => {
    const store = memoryStore();
    store.set("zip", { at: 0, boards: [] });
    const get = web(pages);
    await fetchYcBoards({ get, store, now: DISCOVER.yc.boardTtlMs + 1 });
    expect(get.asked).toContain(`${DISCOVER.yc.site}/companies/zip`);
  });
  it("drops a remembered board of a kind the tool no longer reads", async () => {
    const store = memoryStore();
    store.set("zip", { at: 1, boards: [{ ats: "taleo", slug: "zip", company: "Zip" }] });
    expect(await fetchYcBoards({ get: web({ [listing]: page("listing") }), store, now: 2 })).toEqual([]);
  });
});
