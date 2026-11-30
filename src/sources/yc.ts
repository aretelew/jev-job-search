/**
 * Y Combinator companies that are hiring, as company boards to poll. ycombinator.com's job listings
 * are drawn on the server: each page carries its data as JSON in a `data-page` attribute. A listing
 * names the companies, and each company's own page gives its website. The board is then found the
 * way a person would find it: a link to it on the company's site or careers page, or, for Ashby,
 * which most YC companies use, a board under the company's name whose own page names the same
 * website. A company whose jobs are only on Work at a Startup has no such board and is left out:
 * applying there needs a YC sign-in.
 *
 * What was found for each company is kept for a week (DISCOVER.yc.boardTtlMs), so a later search
 * reads only the listings and the companies it has not seen. That is the one cache: the pages
 * themselves are not kept.
 */
import { z } from "zod";
import { DISCOVER, PATHS } from "../config.js";
import { atsFromUrl, hostIs } from "../jobs/normalize.js";
import { KeyedCache } from "../util/cache.js";
import { getText, mapLimit } from "../util/http.js";
import { spacer } from "../util/pace.js";
import { decodeEntities } from "../util/text.js";
import { slugGuesses } from "./ats/greenhouse.js";
import { readable } from "./ats/readers.js";
import { boardOf, type Board } from "./companies.js";

const YC = DISCOVER.yc;

/** A YC company, with its website as a full address. */
export type YcCompany = { slug: string; name: string; website: string | null };

/** A page's text, or null when it could not be read. */
export type Get = (url: string) => Promise<string | null>;

const Listing = z.object({ props: z.object({ jobPostings: z.array(z.object({ companyUrl: z.string() })) }) });

const CompanyPage = z.object({
  props: z.object({
    company: z.object({ slug: z.string(), name: z.string(), website: z.string().nullable().optional() }),
  }),
});


/** The JSON a ycombinator.com page carries in its `data-page` attribute, or null for a page without it. */
export function ycPageData(html: string): unknown {
  const m = /\bdata-page="([^"]*)"/.exec(html);
  if (!m) return null;
  try {
    return JSON.parse(decodeEntities(m[1] as string));
  } catch {
    return null;
  }
}

/** The YC slugs of the companies a listing shows, once each. */
export function parseYcListing(html: string): string[] {
  const page = Listing.safeParse(ycPageData(html));
  if (!page.success) return [];
  return [...new Set(page.data.props.jobPostings.flatMap((p) => /^\/companies\/([a-z0-9-]+)$/i.exec(p.companyUrl)?.[1] ?? []))];
}

/** A company's slug, name and website, from its page on ycombinator.com. */
export function parseYcCompany(html: string): YcCompany | null {
  const page = CompanyPage.safeParse(ycPageData(html));
  if (!page.success) return null;
  const c = page.data.props.company;
  const website = c.website?.trim();
  return { slug: c.slug, name: c.name.trim(), website: website ? withScheme(website) : null };
}

/** A site written with or without its scheme ("ziphq.com"), as a full address. */
const withScheme = (link: string): string => (/^[a-z]+:\/\//i.test(link) ? link : `https://${link}`);

/** A site's host without "www.", for comparing two links to one company's site. Empty for a link that is not one. */
export function siteDomain(link: string): string {
  try {
    return new URL(withScheme(link)).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * Every web address in a page: in its links, its scripts, its JSON and the pages it embeds, which
 * arrive with their quotes written as entities. Page text is data: nothing here is run.
 */
function addressesIn(html: string): string[] {
  const text = decodeEntities(html).replace(/\\\//g, "/");
  return [...new Set(text.match(/https?:\/\/[^\s"'<>`\\)]+/gi) ?? [])];
}

/** The job boards a page links to that the tool can read, worked out from each link the way the lists' links are. */
export function boardLinksIn(html: string, company: string): Board[] {
  const found = new Map<string, Board>();
  for (const url of addressesIn(html)) {
    const b = boardOf(atsFromUrl(url), url, company);
    if (b) found.set(`${b.ats}:${b.slug.toLowerCase()}`, b);
  }
  return [...found.values()];
}

/** The first link on a company's own site that reads as its careers page. */
export function careersLinkIn(html: string, website: string): string | null {
  const domain = siteDomain(website);
  if (!domain) return null;
  for (const m of html.matchAll(/\bhref="([^"]+)"/gi)) {
    let url: URL;
    try {
      url = new URL(decodeEntities(m[1] as string), website);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol) || !hostIs(url.hostname.toLowerCase(), domain)) continue;
    if (/\/(careers?|jobs|join(-us)?|hiring|work-with-us)(\/|$)/i.test(url.pathname)) return url.toString();
  }
  return null;
}

/** The website an Ashby board's own page names for the company it belongs to. */
export function ashbyWebsite(html: string): string | null {
  const m = /"organization":\{[^{}]*?"publicWebsite":("(?:[^"\\]|\\.)*")/.exec(html);
  if (!m) return null;
  try {
    const site = z.string().safeParse(JSON.parse(m[1] as string));
    return site.success ? site.data : null;
  } catch {
    return null;
  }
}

/** The names an Ashby board for this company would likely have: its YC slug, its name as board names are guessed elsewhere, its site's name. */
export function ashbyCandidates(co: YcCompany): string[] {
  const stem = siteDomain(co.website ?? "").split(".")[0] ?? "";
  return [...new Set([co.slug, co.slug.replace(/-/g, ""), ...slugGuesses(co.name), stem].filter(Boolean))];
}

/**
 * The boards a company posts its jobs on. A board its own site links to is taken as it is. An Ashby
 * board found by its name is taken only when Ashby names the same website for it: another company
 * may have that name. None means the jobs are only on Work at a Startup, or on a board the tool does
 * not read, and the company is left out. Null when the company's site could not be read and nothing
 * else was found: that is not known yet.
 */
export async function resolveYcCompany(co: YcCompany, get: Get): Promise<Board[] | null> {
  const site = co.website;
  if (!site) return [];
  const fits = (boards: Board[]) => boards.length > 0 && boards.length <= YC.maxBoardsPerSite;

  const home = await get(site);
  if (home) {
    const linked = boardLinksIn(home, co.name);
    if (fits(linked)) return linked;
    const careers = careersLinkIn(home, site) ?? new URL("/careers", site).toString();
    const page = await get(careers);
    const there = page ? boardLinksIn(page, co.name) : [];
    if (fits(there)) return there;
  }

  const domain = siteDomain(site);
  for (const slug of ashbyCandidates(co)) {
    const page = await get(`${YC.ashbyBoardPage}${encodeURIComponent(slug)}`);
    const named = page ? ashbyWebsite(page) : null;
    if (named && siteDomain(named) === domain) return [{ ats: "ashby", slug, company: co.name }];
  }
  return home ? [] : null;
}

const perSite = spacer(YC.gapMs);

/** Reads a page, one request at a time per site. A page that fails is null. */
const livePage: Get = (url) => perSite(new URL(url).hostname, () => getText(url).catch(() => null));

/** What was found for one company, as kept in the cache file. A board the tool no longer reads is dropped. */
const Found = z.object({
  at: z.number(),
  boards: z.array(z.object({ ats: z.string(), slug: z.string(), company: z.string() })).transform((bs) => bs.filter((b): b is Board => readable(b.ats))),
});
type Found = z.infer<typeof Found>;
type Store = Pick<KeyedCache<unknown>, "get" | "set" | "save">;

/** Every board of a YC company that is hiring engineers now, as far as one search can find them. */
export async function fetchYcBoards(opts: { get?: Get; store?: Store; now?: number; log?: (line: string) => void } = {}): Promise<Board[]> {
  const get = opts.get ?? livePage;
  const store = opts.store ?? new KeyedCache<unknown>(PATHS.ycBoards, "all", YC.maxCached);
  const now = opts.now ?? Date.now();
  const log = opts.log ?? (() => {});

  const pages = await mapLimit(YC.listings, YC.concurrency, (listing) => get(`${YC.site}${listing}`));
  const slugs = [...new Set(pages.flatMap((p) => (p.ok && p.value ? parseYcListing(p.value) : [])))];

  // What is known about each company: a fresh entry from the cache, or null until it is looked up.
  const known = new Map<string, Found | null>(slugs.map((slug) => {
    const f = Found.safeParse(store.get(slug));
    return [slug, f.success && now - f.data.at < YC.boardTtlMs ? f.data : null];
  }));
  const toFind = slugs.filter((slug) => !known.get(slug));
  const results = await mapLimit(toFind, YC.concurrency, async (slug) => {
    const html = await get(`${YC.site}/companies/${slug}`);
    const co = html ? parseYcCompany(html) : null;
    // A company whose page or site could not be read is tried again next time rather than remembered as boardless.
    return co ? resolveYcCompany(co, get) : null;
  });
  results.forEach((r, i) => {
    if (!r.ok || !r.value) return;
    const found: Found = { at: now, boards: r.value };
    store.set(toFind[i] as string, found);
    known.set(toFind[i] as string, found);
  });
  store.save();

  const boards = [...known.values()].flatMap((f) => f?.boards ?? []);
  log(`[sources] yc: ${slugs.length} hiring companies, ${new Set(boards.map((b) => b.company)).size} with a board the tool reads (${toFind.length} looked up)`);
  return boards;
}
