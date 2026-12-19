/**
 * Pure-code filters that run before JEV so the model never sees a job we
 * would refuse anyway. Each returns a reason string or null. The reasons
 * end up in the CSV so a skipped job is explainable.
 */
import { DISCOVER } from "../config.js";
import { ageDays, type Job } from "./normalize.js";
import { isWalled } from "./walled.js";
import type { RoleLevel } from "../profile/schema.js";
import { LIST_LEVELS } from "../sources/lists.js";

const NON_SOFTWARE_TITLE =
  /\b(hardware|mechanical|electrical|civil|chemical|aerospace|manufacturing|industrial|process|structural|rf|asic|fpga|pcb|silicon|analog|mixed[- ]signal|product manager|program manager|project manager|technical program|product design|ux|ui designer|graphic|marketing|sales|recruit|finance intern|accounting|legal|hr |human resources|supply chain|operations analyst|business analyst|data analyst|quant|trading|phd|postdoc|technician|physical|optics|photonics|materials|biomed|clinical|nurse|teacher)\b/i;

/** A title that matches NON_SOFTWARE_TITLE is rescued when it also says one of these. */
const SOFTWARE_TITLE = /software|developer|programm|full[- ]stack|backend|frontend|front[- ]end|back[- ]end|\bswe\b|web engineer|mobile engineer|platform engineer|firmware|embedded|test automation|machine learning/i;

const FRENCH_TITLE = /\b(stagiaire|développeur|developpeur|ingénieur|ingenieur|stage\b|alternance|poste)\b/i;

const US_STATE = /\b(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/;
const US_CITY = /united states|\bUSA?\b|\bSF\b|\bNYC\b|\bLA\b|new york|san francisco|south san francisco|seattle|austin|boston|chicago|los angeles|bay area|palo alto|menlo park|mountain view|sunnyvale|san jose|redwood city|san mateo|santa clara|cupertino|oakland|berkeley|denver|atlanta|dallas|houston|miami|washington|arlington|bellevue|redmond|kirkland|portland|phoenix|philadelphia|pittsburgh|detroit|minneapolis|salt lake|las vegas|san diego|irvine|raleigh|durham|charlotte|nashville|columbus|cambridge, ma|jersey city|brooklyn|manhattan/i;
const CA_PROVINCE = /\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b|\bCanada\b|Toronto|Vancouver|Montreal|Montréal|Calgary|Edmonton|Ottawa|Waterloo|Kitchener|Victoria|Winnipeg|Halifax|Québec|Quebec|Mississauga|Burnaby|Markham/i;

export type LocationTier = "vancouver" | "canada" | "remote" | "us" | "international" | "unclear";

/** Workday writes a site as country, region, then the place: "GB-NU-CRAMLINGTON", "US-CA-San Jose". */
const SITE_CODE = /^([A-Z]{2})-[A-Z0-9]{1,3}-(.*)$/;
/** What a site in another country reads as. No pattern here matches it, so it can only be international. */
const ELSEWHERE = "outside North America";

/**
 * A posting's locations as one string for the patterns here. A Workday site code is read by its country,
 * and its region code is never read on its own: "GB-NU" is Northumberland, not Nunavut, and "DE-BW" is Germany, not Delaware.
 */
function readable(locations: string[]): string {
  return locations
    .map((location) => {
      const [, country, place] = SITE_CODE.exec(location.trim()) ?? [];
      if (!country) return location;
      return country === "US" ? "United States" : country === "CA" ? `${place}, Canada` : ELSEWHERE;
    })
    .join(" | ");
}

/** The country a posting's locations name, when one of them does: "San Francisco, Remote" is the United States, "KOHO (CAN), Remote" is Canada. */
export function countryOfLocations(locations: string[]): "Canada" | "United States" | null {
  const all = readable(locations);
  if (CA_PROVINCE.test(all) || /\bCAN\b/.test(all)) return "Canada";
  if (US_STATE.test(all) || US_CITY.test(all)) return "United States";
  return null;
}

/** Countries outside North America that postings often name. "One Canada Square, London (UK)" is in the United Kingdom, not Canada. */
const OTHER_COUNTRY = /\b(UK|United Kingdom|England|Scotland|Ireland|Germany|France|Netherlands|Spain|Portugal|Italy|Poland|Switzerland|Sweden|India|China|Japan|Singapore|Australia|Brazil|Mexico|Israel)\b/gi;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A country as the patterns here name it: "USA" and "U.S." are the United States. Any other name is kept as written. */
function countryName(name: string): string {
  const trimmed = name.trim();
  if (/^(united states( of america)?|u\.?s\.?a?\.?)$/i.test(trimmed)) return "United States";
  if (/^canada$/i.test(trimmed)) return "Canada";
  return trimmed;
}

/**
 * The countries one location names: Canada and the United States by their places, any other
 * country by its name. A Workday site in another country names a country no pattern here reads,
 * so it is given as ELSEWHERE, which no person excludes.
 */
function countriesNamed(location: string, names: string[]): string[] {
  const text = readable([location]);
  if (text === ELSEWHERE) return [ELSEWHERE];
  const named = new Set<string>();
  if (CA_PROVINCE.test(text) || /\bCAN\b/.test(text)) named.add("Canada");
  if (US_STATE.test(text) || US_CITY.test(text)) named.add("United States");
  for (const [country] of text.matchAll(OTHER_COUNTRY)) named.add(country);
  for (const name of names) if (new RegExp(`\\b${escapeRe(name)}\\b`, "i").test(text)) named.add(name);
  return [...named];
}

/**
 * Why a posting is skipped when every place it lists is in a country the person will not work in
 * (`preferences.excludedCountries`): "Toronto, ON" and "Remote, Canada" are in Canada. A posting
 * that also lists a place elsewhere, or a place no pattern here puts in a country ("Remote"), is
 * kept, so the employer's own country never matters, only where the work is.
 */
export function excludedCountryReason(locations: string[], excluded: string[]): string | null {
  const names = excluded.map(countryName);
  const isExcluded = (country: string) => names.some((n) => n.toLowerCase() === country.toLowerCase());
  if (!names.length || !locations.length) return null;
  let found: string | null = null;
  for (const location of locations) {
    const named = countriesNamed(location, names);
    if (!named.length || !named.every(isExcluded)) return null;
    found ??= named[0] ?? null;
  }
  return found ? `located in ${found}, where you will not work` : null;
}

const INTERN_TITLE = /\b(intern|interns|internship|internships|co-?op|work term|placement|werkstudent|praktikum|apprentice|apprenticeship)\b/i;
const NEW_GRAD_TITLE = /\b(new grad|new grads|new graduate|new graduates|recent grad|recent graduate|university grad|university graduate|entry[- ]level|early[- ]career)\b/i;

/** Why a job is skipped when it is a kind of role the person left out of `preferences.levels`. */
export const UNWANTED_LEVEL: Record<RoleLevel, string> = {
  new_grad: "new grad role, not an internship",
  internship: "internship, not a new grad role",
};

/**
 * Why a posting is skipped when it is a kind of role the person did not ask for (`preferences.levels`),
 * as far as code can tell: a title that says intern, a title that says new grad, or a posting found
 * only on a new-grad list whose title never says intern. Anything less certain is left to the rating.
 */
export function levelReason(job: Pick<Job, "title" | "source">, levels: readonly RoleLevel[] | undefined): string | null {
  if (!levels?.length) return null;
  const intern = INTERN_TITLE.test(job.title);
  const newGrad = NEW_GRAD_TITLE.test(job.title);
  if (!levels.includes("new_grad")) {
    if (newGrad && !intern) return UNWANTED_LEVEL.new_grad;
    const lists = job.source.split("+");
    const kinds = lists.map((s) => LIST_LEVELS[s]);
    const newGradListed = kinds.includes("new_grad") && !kinds.includes("internship");
    if (newGradListed && !intern) return "from a new-grad list, not an internship";
  }
  if (!levels.includes("internship") && intern && !newGrad) return UNWANTED_LEVEL.internship;
  return null;
}

export function locationTier(locations: string[]): LocationTier {
  const all = readable(locations);
  if (/vancouver|burnaby|richmond, bc|surrey, bc/i.test(all)) return "vancouver";
  if (CA_PROVINCE.test(all)) return "canada";
  if (/remote/i.test(all) && !/remote.*(us|united states|usa)\b/i.test(all)) return "remote";
  if (US_STATE.test(all) || US_CITY.test(all)) return "us";
  if (/remote/i.test(all)) return "remote";
  if (all.trim() === "") return "unclear";
  return "international";
}

/** us: the candidate's standing in the United States. A candidate who may work there without sponsorship, now and later, is not ruled out by "no sponsorship". */
export function preFilter(
  job: Job,
  now = new Date(),
  walled: (url: string) => boolean = isWalled,
  us: { authorized: boolean; citizen: boolean } = { authorized: false, citizen: false },
  maxAgeDays: number = DISCOVER.maxAgeDays,
  /** True for a job on an account board where the person has an account, or let the tool make one. */
  mayApplyWithAccount: (url: string) => boolean = () => false,
): string | null {
  if (job.ats === "workday" && !mayApplyWithAccount(job.url)) return "workday (needs an account per company)";
  if (job.ats === "taleo" || job.ats === "oracle" || job.ats === "successfactors" || job.ats === "icims" || job.ats === "amazon") {
    return `${job.ats} (needs an account)`;
  }
  if (walled(job.url)) return "careers site needs an account";
  const age = ageDays(job, now);
  if (age !== null && age > maxAgeDays) return `posted ${age} days ago`;
  if (NON_SOFTWARE_TITLE.test(job.title) && !SOFTWARE_TITLE.test(job.title)) {
    return "title is not a software role";
  }
  if (FRENCH_TITLE.test(job.title)) return "non-English posting";
  if (job.degrees.length && !job.degrees.some((d) => /bachelor|associate|bootcamp|certificate/i.test(d))) {
    return "advanced degree required";
  }
  const tier = locationTier(job.locations);
  if (tier === "us" && job.sponsorship === "none" && !us.authorized) return "US role, no sponsorship";
  if (tier === "us" && job.sponsorship === "citizenship" && !us.citizen) return "US citizenship required";
  if (/\bunpaid\b|volunteer/i.test(job.title)) return "unpaid";
  return null;
}
