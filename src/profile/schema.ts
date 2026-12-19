/**
 * The candidate profile. The real file lives at data/profile.json and is
 * git-ignored. data/profile.example.json is the redacted template.
 * Every answer the tool writes into a form is derived from this file, the
 * answer bank, or Claude drafting free text from it. Nothing is invented.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { PATHS } from "../config.js";

const YesNo = z.enum(["yes", "no"]);
/** A voluntary self-identification question may be declined. */
const YesNoDecline = z.enum(["yes", "no", "decline"]);
/**
 * Kinds of acknowledgment a person may approve once for every posting: a privacy notice read, where the
 * work is done, the application's terms and conditions, and one that gives up a right (arbitration, a
 * waiver, a non-compete, a background check). Without "binding", one that gives something up waits for them.
 */
export const AgreementKind = z.enum(["privacy", "workplace", "terms", "binding"]);
export type AgreementKind = z.infer<typeof AgreementKind>;

/** A kind of role a candidate may look for. */
export const RoleLevel = z.enum(["internship", "new_grad"]);
export type RoleLevel = z.infer<typeof RoleLevel>;

export const ProfileSchema = z.object({
  name: z.object({
    first: z.string().min(1),
    last: z.string().min(1),
    preferred: z.string().optional(),
  }),
  pronouns: z.string().optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  email: z.string().email(),
  phone: z.object({
    /** Digits only, no country code. */
    national: z.string().regex(/^\d{7,15}$/),
    countryCode: z.string().regex(/^\+\d{1,3}$/),
  }),
  address: z.object({
    line1: z.string(),
    line2: z.string().optional(),
    city: z.string(),
    region: z.string(),
    regionCode: z.string(),
    postalCode: z.string(),
    country: z.string(),
    countryCode: z.string().length(2),
  }),
  /**
   * Where the person says they are based, when that is not the town on the mailing address (a suburb
   * given as the nearby city). A Location field, the writer and the resume header use it; the address
   * fields of a form keep the mailing address. Left out, the address city is the location.
   */
  location: z
    .object({
      city: z.string().min(1),
      region: z.string().min(1),
      regionCode: z.string().optional(),
    })
    .optional(),
  links: z.object({
    linkedin: z.string().url(),
    github: z.string().url(),
    website: z.string().url().optional(),
    portfolio: z.string().url().optional(),
  }),
  education: z
    .array(
      z.object({
        school: z.string(),
        degree: z.string(),
        field: z.string(),
        /** Other names the same field goes by, tried in this order on a list that does not have `field` ("Computer Science" for "Computing Science"). A box that takes any text still gets `field`. */
        fieldAlso: z.array(z.string()).optional(),
        minor: z.string().optional(),
        startMonth: z.number().int().min(1).max(12),
        startYear: z.number().int(),
        gradMonth: z.number().int().min(1).max(12),
        gradYear: z.number().int(),
        status: z.enum(["in_progress", "completed", "transferred"]),
        gpa: z
          .object({
            cumulative: z.number().optional(),
            major: z.number().optional(),
            scale: z.number().default(4),
            /** When false the GPA is only given if a form will not submit without it. */
            volunteer: z.boolean().default(false),
          })
          .optional(),
      }),
    )
    .min(1),
  experience: z.array(
    z.object({
      company: z.string(),
      title: z.string(),
      location: z.string(),
      start: z.string(),
      end: z.string(),
      current: z.boolean().default(false),
      /** False for a role that was not a paid job: a club, a team, a society. It is still experience, never an employer. */
      paid: z.boolean().default(true),
      bullets: z.array(z.string()),
    }),
  ),
  projects: z.array(
    z.object({
      name: z.string(),
      role: z.string(),
      start: z.string(),
      end: z.string(),
      link: z.string().optional(),
      bullets: z.array(z.string()),
    }),
  ),
  skills: z.object({
    languages: z.array(z.string()),
    frameworks: z.array(z.string()),
    tools: z.array(z.string()),
  }),
  spokenLanguages: z.array(z.object({ name: z.string(), level: z.string() })),
  workAuthorization: z.object({
    citizenships: z.array(z.string()).min(1),
    /** Countries where the candidate can work without sponsorship. */
    authorizedCountries: z.array(z.string()).min(1),
    /**
     * Countries where the candidate may work now or by the start date, but will need the employer
     * to sponsor a visa later (a student on US OPT or STEM OPT, for example). A question whether
     * they are authorized to work there is answered Yes, and one whether they will need
     * sponsorship is answered Yes too. A country listed here needs sponsorship even if
     * `authorizedCountries` names it as well.
     */
    authorizedWithSponsorshipLater: z.array(z.string()).optional(),
    /** Whether sponsorship would be needed in any country not listed above. Left out, the tool never answers it. */
    requiresSponsorshipElsewhere: z.boolean().optional(),
    /** One sentence, used verbatim when a form asks to explain status. */
    statement: z.string(),
  }),
  demographics: z.object({
    gender: z.string(),
    ethnicity: z.string(),
    hispanicOrLatino: YesNoDecline,
    veteran: YesNoDecline,
    disability: YesNoDecline,
    sexualOrientation: z.string(),
    transgender: YesNoDecline,
  }),
  preferences: z.object({
    /** Hold affirmative agreements and acknowledgments for the candidate's own review. */
    reviewAgreements: z.boolean().optional(),
    /** Explicit approval for one exact answer on one posting; other agreements still require review. */
    approvedAgreements: z.array(z.object({ jobId: z.string(), label: z.string(), value: z.string() })).optional(),
    /** Kinds of acknowledgment approved for every posting, even with reviewAgreements: a privacy notice, where the work is done, the application's terms and conditions. */
    acceptedAgreements: z.array(AgreementKind).optional(),
    /** The person lets the tool sign for them: their full name where a form asks them to type it to sign, today's date as the date signed. Left out, a signature waits for them. */
    signForMe: z.boolean().optional(),
    /** Mandatory search conditions; ambiguous matches stay out of the application queue. */
    searchRequirements: z.string().optional(),
    /**
     * Countries the candidate will not work in, whatever the employer offers. A job is skipped
     * before rating when every place it lists is in one of them; an employer based there with a
     * job somewhere else is kept.
     */
    excludedCountries: z.array(z.string()).optional(),
    /**
     * The kinds of role the candidate is looking for. Left out, both. A job of a kind left out is
     * skipped: before rating when its title or the list it came from says so, and by the rating
     * when JEV reads it as that kind.
     */
    levels: z.array(RoleLevel).min(1).optional(),
    internshipYear: z.number().int().optional(),
    earliestStart: z.string(),
    availability: z.string(),
    /** Left empty on purpose: the tool never volunteers a number. */
    salaryExpectation: z.string(),
    /** What goes in a salary box that will not submit empty, when salaryExpectation is empty. */
    salaryIfRequired: z.string().default("Negotiable"),
    willingToRelocate: YesNo,
    remote: z.enum(["preferred", "open", "no"]),
    preferredLocations: z.array(z.string()),
    /**
     * Cities in the order the candidate would take them, for a form that lets them choose only one
     * office: the posting's own city comes first, then these, then the form's first eligible one.
     */
    preferredOffices: z.array(z.string()).default([]),
    howDidYouHear: z.string(),
    /** What to do when a form requires references. "skip" logs and moves on. */
    references: z.enum(["skip"]),
    /** "never" skips a form that requires one. "when_asked" writes a cover letter for this job whenever a form has a box for one, as if apply --cover. */
    coverLetter: z.enum(["never", "when_asked"]),
    /**
     * How far a tailored resume may move from the candidate's own. "rewrite" picks the bullets that
     * matter for the posting and cuts the rest. "light" keeps every job, project and bullet in the
     * profile's order and only puts the relevant bullets first and uses the posting's words.
     * "same_layout" keeps every job, project and bullet in place and may rewrite any bullet from its
     * own entry's facts, as long as it takes the same number of lines on the page as the person's own.
     */
    resumeEdits: z.enum(["rewrite", "light", "same_layout"]).default("rewrite"),
  }),
  resume: z.object({
    /** Absolute path on the machine that runs the browser. */
    path: z.string(),
    filename: z.string(),
  }),
  /** An academic transcript, attached only to a file box that asks for one. Leave it out and such a form is held for you. */
  transcript: z.object({ path: z.string() }).optional(),
  /** Three or four sentences used as the candidate side of every JEV rating call. */
  summary: z.string().min(40),
  /** Short facts Claude may use when drafting free text. Nothing outside this list is claimed. */
  facts: z.array(z.string()),
  /**
   * Standing answers: how the candidate wants a recurring question answered.
   * JEV reads them when it picks an option; Claude reads them when it drafts.
   */
  answers: z.array(z.object({ question: z.string(), answer: z.string() })).default([]),
});

export type Profile = z.infer<typeof ProfileSchema>;

export function loadProfile(file = PATHS.profile): Profile {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    throw new Error(`No profile at ${file}. Copy data/profile.example.json to data/profile.json and fill it in.`);
  }
  const parsed = ProfileSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error(`data/profile.json is invalid:\n${parsed.error.message}`);
  return parsed.data;
}

/** Where the candidate is based: `location` when the profile gives one, else the mailing address's city and region. */
export function basedIn(profile: Pick<Profile, "address" | "location">): { city: string; region: string; regionCode: string; country: string } {
  const { address, location } = profile;
  if (!location) return { city: address.city, region: address.region, regionCode: address.regionCode, country: address.country };
  return { city: location.city, region: location.region, regionCode: location.regionCode ?? "", country: address.country };
}

/** Countries where the candidate may work now but will need sponsorship later. Empty when the profile lists none. */
export function sponsorshipLater(profile: Pick<Profile, "workAuthorization">): string[] {
  return profile.workAuthorization.authorizedWithSponsorshipLater ?? [];
}

/**
 * The candidate's standing in the United States. Most postings on the lists are American and many
 * refuse sponsorship, so discovery needs to know whether that rules the candidate out.
 * `authorized` means authorized without sponsorship, now and later: a candidate who will need
 * sponsorship later (US OPT) is not, since a posting that refuses sponsorship refuses them.
 */
/**
 * The preferences a form or a written answer may draw on. The tool's own settings stay out: the
 * agreements approved for other postings, whether agreements wait for review, and the search
 * conditions only decide what the tool does, never what a form is told.
 */
export function candidatePreferences(profile: Pick<Profile, "preferences">) {
  const { approvedAgreements: _approved, acceptedAgreements: _kinds, reviewAgreements: _review, searchRequirements: _search, excludedCountries: _excluded, levels: _levels, internshipYear: _year, ...rest } = profile.preferences;
  return rest;
}

export function usStatus(profile: Pick<Profile, "workAuthorization">): { authorized: boolean; citizen: boolean } {
  const isUs = (c: string) => /^(united states( of america)?|u\.?s\.?a?\.?)$/i.test(c.trim());
  const later = sponsorshipLater(profile).some(isUs);
  return { authorized: !later && profile.workAuthorization.authorizedCountries.some(isUs), citizen: profile.workAuthorization.citizenships.some(isUs) };
}

export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export function monthName(m: number): string {
  return MONTHS[m - 1] ?? String(m);
}
