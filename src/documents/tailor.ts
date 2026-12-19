/**
 * A resume and a cover letter written for one job, from the profile and the posting, by the
 * writer. Every line of them is checked against the profile before it is kept: a number the
 * profile does not hold, or a name of a tool or a place the profile never mentions, is a claim
 * the candidate did not make, and the document is refused. The method follows the drafter and
 * verifier workflow of MadsLorentzen/ai-job-search (MIT), redone here in code against the profile.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { DOCUMENTS, PATHS } from "../config.js";
import { candidateContext, contextFingerprint, runWriter, writerLabel } from "../answers/resolve.js";
import { jobContext } from "../answers/context.js";
import type { QueueEntry } from "../jobs/queue.js";
import type { Profile } from "../profile/schema.js";
import { hashOf } from "../util/cache.js";
import { conformShape, fitLayout, type Misfit } from "./layout.js";
import { coverHtml, measureLines, prettyMonth, printPdf, resumeHtml, sameName } from "./render.js";

export const Tailored = z.object({
  /** One line under the name: the role the candidate is applying for, in the posting's words. */
  headline: z.string().min(3).max(120),
  /** Two or three sentences, written for this posting. */
  summary: z.string().min(40).max(900),
  /** The skills that matter for this posting, most relevant first, each one taken from the profile. A longer list is cut, not refused. */
  skills: z.array(z.string().min(1).max(60)).min(3).transform((a) => a.slice(0, DOCUMENTS.maxSkills)),
  /** The profile's jobs, with the bullets that matter for this posting, in the profile's own words. */
  experience: z.array(z.object({ company: z.string(), title: z.string(), bullets: z.array(z.string().min(10).max(400)).min(1) })).min(1),
  projects: z.array(z.object({ name: z.string(), bullets: z.array(z.string().min(10).max(400)).min(1) })).default([]),
  coverLetter: z.object({ greeting: z.string().max(80), paragraphs: z.array(z.string().min(40).max(1200)).min(2).transform((p) => p.slice(0, 5)), closing: z.string().max(80) }).optional(),
  /** The posting's keywords the resume now carries, and the ones the profile cannot support. */
  keywordsCovered: z.array(z.string()).default([]),
  keywordsMissing: z.array(z.string()).default([]),
});
export type Tailored = z.infer<typeof Tailored>;

export type Documents = { dir: string; resume: string; cover: string | null; coverText: string | null; json: string };

/** What this run wants: a resume written per job, and a cover letter wherever a form has a box for one. Off unless asked. */
let policy = { resume: false, cover: false };
export const documentPolicy = () => policy;
export const setDocumentPolicy = (p: { resume: boolean; cover: boolean }) => {
  policy = p;
};

export type ResumeEdits = Profile["preferences"]["resumeEdits"];

const COMMON = [
  "You write a one-page resume and, when asked, a one-page cover letter for one candidate and one job posting. You are given the candidate's facts, experience, projects and skills, the voice rules, and the posting.",
  "Reply with one JSON object and nothing else: {\"headline\": string, \"summary\": string, \"skills\": [string], \"experience\": [{\"company\": string, \"title\": string, \"bullets\": [string]}], \"projects\": [{\"name\": string, \"bullets\": [string]}], \"coverLetter\": {\"greeting\": string, \"paragraphs\": [string], \"closing\": string} | omitted, \"keywordsCovered\": [string], \"keywordsMissing\": [string]}.",
  "",
  "Truth comes first.",
  "- Every company, title, project, date, number, tool, language, place and credential comes from the candidate's facts. Never add one. A keyword the posting wants and the candidate's facts do not support goes in keywordsMissing, never in the resume.",
  "- A bullet may not add a number, a tool or an outcome that its own job or project does not have.",
  "- Work authorization, citizenship, education and dates are exactly as given and are not mentioned unless the posting asks.",
  "",
  "What makes it tailored.",
  "- The headline names the role in the posting's words. The summary says in two or three sentences what the candidate has built and why it fits this posting.",
  "- Skills: only skills the facts hold, ordered by what the posting asks for first. Use the posting's spelling when the facts have the same thing.",
];

const SKILLS_IN_ORDER =
  "- Skills: every skill in the facts' skills list, the ones the posting asks for first. You may add a language, framework or tool that a bullet names when the posting asks for it. A skill is a language, framework or tool, never a phrase from a bullet.";

/** What the resume may do with the candidate's own entries, by how far the person lets it move from theirs. */
const ENTRIES: Record<ResumeEdits, string[]> = {
  rewrite: [
    "- Bullets are the candidate's own bullets.",
    `- Bullets are kept whole or shortened. You may reorder them and pick the ones that matter for this posting, at most ${DOCUMENTS.maxBullets} to an entry.`,
    "- Experience: every job from the facts, most recent first, with the bullets that speak to this posting. Projects: the ones that speak to it, with their bullets.",
  ],
  light: [
    "- Bullets are the candidate's own bullets.",
    "- Light edits only. The candidate's experience and projects, as given and in that order, are their own resume, and it stays their resume.",
    "- Experience: every job from the facts, in the order given, with every one of its bullets. Projects: every project, in the order given, with every one of its bullets. Never drop or merge a bullet.",
    "- Within a job or a project, put the bullets that speak to this posting first.",
    "- Keep each bullet word for word, except where the posting names something the bullet already says in other words: then use the posting's word. Change a few words at most, in a few bullets at most.",
    SKILLS_IN_ORDER,
  ],
  same_layout: [
    "- Same layout: the resume keeps the candidate's own shape. Only the words change, and they may change completely.",
    "- Experience: every job from the facts, in the order given, with exactly as many bullets as the job has in the facts. Projects: every project, in the order given, with exactly as many bullets as it has. Never add, drop, merge or move a bullet.",
    "- Before writing, pick the three things this posting wants most. Give each bullet the one of them it best proves, and open the bullet with it: the verb and what the work did that matters to this posting come first, then how, with the tools.",
    "- Write each bullet fresh, as the strongest true line this candidate could put in front of this posting's hiring manager. The old wording is material, not a draft to touch up: you need not keep a single phrase of it.",
    "- Pull from anywhere in the same job or project: any of its bullets, its title, its role. Lead with what the posting cares about most. Name the work in the posting's own vocabulary when it is the same thing (a script that pulls prices every night is a data pipeline; a check that runs on every commit is CI automation). Say plainly what the work was and what it made possible.",
    "- Keep the concrete parts: every tool, number and name the posting would care about stays in. Never trade a named tool for a vaguer word.",
    "- Start every bullet with a strong past-tense verb that says what the candidate did (Built, Designed, Led, Automated, Shipped). Never open with Used, Helped, Worked, Assisted, Participated, Logged or Responsible.",
    "- The line between bold and false: you may reframe, regroup and sharpen, but never add a number, a tool, a result, a scale or a responsibility the job or project does not state. What it says comes from that job or project, never from another one.",
    "- Each bullet takes the place of the bullet at the same position and keeps its length: within about 10% of the characters `layout` gives for that position, so it takes the same lines on the page.",
    SKILLS_IN_ORDER,
  ],
};

const LETTER = [
  "- The cover letter must read as the candidate typed it in one go, in the register of the voice rules and the example in them: short plain sentences, mostly under 20 words, concrete things that shipped, no stock phrases of any kind, no dashes as punctuation, no semicolons, no exclamation marks, no lists of three adjectives, no \"not only X but Y\". It says what was built and what the candidate wants to do next, and stops. Under 240 words.",
  "- Cover letter, when asked: greeting, three or four paragraphs, closing. The closing is the sign-off words only (\"Sincerely,\" or \"Thank you for your time,\"); the name is printed under it by the page. Paragraph one names the role and one specific thing from the posting. The middle ties two or three concrete facts to what the posting asks for. The last says what the candidate wants to build there. It reads as the candidate typed it, follows the voice rules, and never claims to have done something the facts do not say. The company's own name and the posting's words are fine; nothing else that is not in the facts.",
  "- Plain words. No hype, no em dashes, no exclamation marks, no first-person in the resume bullets.",
];

/** The writer's instructions for one way of editing the resume. */
export const systemFor = (edits: ResumeEdits) => [...COMMON, ...ENTRIES[edits], ...LETTER].join("\n");

/** What the second pass is told to do with the first draft. It returns the same JSON shape, revised. */
const reviewRules = (edits: ResumeEdits) => [
  "You are now the reviewer. Read the draft as the hiring manager for this posting would, then return the revised document in the same JSON shape.",
  {
    light: "Leave every job, project and bullet of the draft in place: this resume takes light edits only. Undo any change to a bullet beyond the posting's word for something the bullet already said.",
    rewrite: "Cut every sentence that says nothing specific. Each bullet starts with a verb and carries one fact. No bullet repeats another.",
    same_layout: "Leave every job, project and bullet of the draft in its place, as many bullets to each as the facts give it. Then push each bullet harder: would this line make the hiring manager for this posting stop? If a bullet still reads like the candidate's old one with a word swapped, rewrite it from its job or project around what the posting asks for. Every bullet opens with a strong verb, keeps the tools and numbers its entry gives, and drops words that say nothing. Keep each within about 10% of the characters `layout` gives for its position, and every fact inside its own job or project.",
  }[edits],
  "The summary leads with the one thing from the facts that best answers what this posting asks for, in plain words.",
  "Skills: the posting's words first, then the rest; nothing the facts do not hold.",
  "Cover letter: the first sentence names something specific about this posting or company, never 'I am applying for'. One paragraph ties two or three facts to the posting's own asks. The last paragraph says what the candidate wants to build there. Three or four short paragraphs, each with something new, under 240 words in all.",
  "Read the letter aloud as the candidate. Any sentence a 20 year old engineer would not say to another engineer gets rewritten in plain words or cut. No stock phrases, no dashes as punctuation, no semicolons, no exclamation marks.",
  "Keep every number and name exactly as in the facts. Add nothing. Remove any claim the facts do not support.",
];

/**
 * What in any short text reads as machine-written: a stock phrase, a dash used as punctuation, an
 * exclamation mark, a semicolon, a sentence that runs on. `body` is the part whose sentences are
 * measured (a letter's paragraphs, without its greeting and sign-off); it is the whole text when not given.
 */
export function tellsIn(text: string, body = text): string[] {
  const lower = text.toLowerCase();
  const tells: string[] = DOCUMENTS.machinePhrases.filter((p) => lower.includes(p)).map((p) => `the phrase "${p}"`);
  if (/[\u2014\u2013]|\s-\s/.test(text)) tells.push("a dash used as punctuation");
  if (text.includes("!")) tells.push("an exclamation mark");
  if (/[;]/.test(text)) tells.push("a semicolon");
  const sentences = body.split(/(?<=[.?])\s+/).filter(Boolean);
  const long = sentences.filter((s) => s.split(/\s+/).length > DOCUMENTS.maxSentenceWords);
  if (long.length) tells.push(`${long.length} sentence(s) over ${DOCUMENTS.maxSentenceWords} words`);
  return tells;
}

/**
 * What in a cover letter reads as machine-written: a stock phrase, a dash used as punctuation, an
 * exclamation mark, a sentence that runs on, a letter that runs long. Empty when it reads as typed.
 */
export function machineTells(t: Tailored): string[] {
  const letter = t.coverLetter;
  if (!letter) return [];
  const tells = tellsIn([letter.greeting, ...letter.paragraphs, letter.closing].join("\n"), letter.paragraphs.join(" "));
  const words = letter.paragraphs.join(" ").split(/\s+/).length;
  if (words > DOCUMENTS.maxLetterWords) tells.push(`${words} words, over ${DOCUMENTS.maxLetterWords}`);
  const starts = letter.paragraphs.filter((p) => /^I\b/.test(p.trim())).length;
  if (letter.paragraphs.length >= 3 && starts === letter.paragraphs.length) tells.push("every paragraph starts with I");
  return tells;
}

/**
 * A checker of claims against the profile: numbers, and capitalized names of tools, places and
 * companies. `other` is text the claims may also come from (a posting, the card of the person a
 * note is written to); `check(text, false)` holds a line to the profile alone.
 */
/** One job or project of the profile: what a bullet under it may claim. */
type Entry = Profile["experience"][number] | Profile["projects"][number];

function claimChecker(profile: Profile, other: string, facts?: Entry | Record<string, never>) {
  const raw = JSON.stringify(facts ?? { e: profile.experience, p: profile.projects, s: profile.skills, f: profile.facts, su: profile.summary, ed: profile.education, n: profile.name, l: profile.links, a: profile.address, lo: profile.location, b: profile.answers }).toLowerCase();
  // "18,000+" in the draft and "18,000" in the profile are the same number; "REST APIs" and "REST API" the same thing.
  const corpus = `${raw} ${raw.replace(/(\d),(?=\d{3})/g, "$1")}`;
  const postingCorpus = other.toLowerCase();
  const plain = new Set<string>(DOCUMENTS.plainWords.map((w) => w.toLowerCase()));
  const known = (word: string, allowPosting: boolean) => {
    const forms = [word, word.replace(/s$/, ""), word.replace(/es$/, ""), `${word}s`];
    return forms.some((f) => f.length >= 2 && (corpus.includes(f) || (allowPosting && postingCorpus.includes(f))));
  };
  const bad = new Set<string>();
  /** Notes every claim in a line. With allowPosting false, the line is held to the profile alone. */
  const check = (text: string, allowPosting: boolean) => {
    for (const n of text.match(/\d[\d,.]*\s*(?:%|k\b|\+)?/g) ?? []) {
      const digits = n.replace(/[^\d]/g, "");
      if (digits.length >= 2 && !corpus.includes(digits) && !(allowPosting && postingCorpus.includes(digits))) bad.add(n.trim());
    }
    const sentences = text.split(/(?<=[.!?:;])\s+|\n+/);
    for (const s of sentences) {
      const words = s.split(/\s+/);
      words.forEach((raw, i) => {
        const w = raw.replace(/^[("'\[]+|[)"',.:;!?\]]+$/g, "");
        if (!/^[A-Z][A-Za-z0-9+#.-]{1,}$/.test(w) || i === 0 || plain.has(w.toLowerCase())) return;
        if (known(w.toLowerCase(), allowPosting)) return;
        bad.add(w);
      });
    }
  };
  /** Notes a skill the profile does not hold. A skill is a phrase; it is the profile's when every word of it that carries meaning is. */
  const checkSkill = (skill: string) => {
    const words = skill.toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length >= 3 && !plain.has(w));
    if (!corpus.includes(skill.toLowerCase()) && !(words.length && words.every((w) => known(w, false)))) bad.add(skill);
  };
  return { check, checkSkill, note: (claim: string) => void bad.add(claim), claims: () => [...bad] };
}

/** The claims in one bullet that its own job or project (`entry`, from the profile) does not hold. */
export function bulletClaims(profile: Profile, text: string, entry: Entry | undefined): string[] {
  const { check, claims } = claimChecker(profile, "", entry ?? {});
  check(text, false);
  return claims();
}

/**
 * The claims a draft makes that the profile does not hold: numbers, and capitalized names of tools,
 * places and companies. A bullet is held to its own job or project: a tool from another one is a claim.
 */
export function unsupportedClaims(t: Tailored, profile: Profile, posting: string): string[] {
  const { check, checkSkill, note, claims } = claimChecker(profile, posting);
  check(t.headline, true);
  check(t.summary, true);
  for (const s of t.skills) checkSkill(s);
  for (const e of t.experience) {
    const own = profile.experience.find((x) => sameName(x.company, e.company));
    if (!own) note(`job at ${e.company}`);
    for (const b of e.bullets) bulletClaims(profile, b, own).forEach(note);
  }
  for (const p of t.projects) {
    const own = profile.projects.find((x) => sameName(x.name, p.name));
    if (!own) note(`project ${p.name}`);
    for (const b of p.bullets) bulletClaims(profile, b, own).forEach(note);
  }
  if (t.coverLetter) for (const p of t.coverLetter.paragraphs) check(p, true);
  return claims();
}

/** A folder name a person can read: Company_Role_id, with anything that is not a letter or a digit folded to one underscore. */
const slug = (s: string) => s.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
export const documentsDir = (entry: Pick<QueueEntry, "job">) => path.join(PATHS.documents, `${slug(entry.job.company)}_${slug(entry.job.title)}_${entry.job.id}`);

/** The folder of a job's tailored documents, found by the job id at the end of its name. */
const findDir = (jobId: string): string | null => {
  if (!existsSync(PATHS.documents)) return null;
  const name = readdirSync(PATHS.documents).find((n) => n.endsWith(`_${jobId}`) || n === jobId);
  return name ? path.join(PATHS.documents, name) : null;
};

/** The tailored documents on disk for a job, when they were written for the current profile, or null. */
export function documentsFor(jobId: string, profile?: Profile): Documents | null {
  const dir = findDir(jobId);
  if (!dir) return null;
  const json = path.join(dir, "tailored.json");
  if (!existsSync(json)) return null;
  try {
    const saved = z.object({ fingerprint: z.string(), tailored: Tailored }).parse(JSON.parse(readFileSync(json, "utf8")));
    if (profile && saved.fingerprint !== tailorFingerprint(profile)) return null;
    const resume = path.join(dir, "resume.pdf");
    const cover = path.join(dir, "cover.pdf");
    if (!existsSync(resume)) return null;
    const letter = saved.tailored.coverLetter;
    return { dir, resume, cover: existsSync(cover) ? cover : null, coverText: letter ? [letter.greeting, ...letter.paragraphs, letter.closing].join("\n\n") : null, json };
  } catch {
    return null;
  }
}

const tailorFingerprint = (profile: Profile) => hashOf(`${contextFingerprint(profile)}|${systemFor(profile.preferences.resumeEdits)}|${writerLabel()}`);

const parseDraft = (text: string): Tailored => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("the writer did not return JSON");
  const r = Tailored.safeParse(JSON.parse(text.slice(start, end + 1)));
  if (!r.success) throw new Error(`the draft is not in the expected shape: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 4).join("; ")}`);
  return r.data;
};

/**
 * Writes the documents for one job: asks the writer, checks every claim against the profile (once
 * more with the unsupported ones named, if the first draft had any), renders the PDFs, and keeps
 * them under documents/tailored/<Company>_<Role>_<job id>/. Existing documents for the same profile are reused unless fresh.
 */
const inflight = new Map<string, Promise<Documents & { tailored: Tailored; reused: boolean }>>();

/** One job's documents are written once at a time: a second call while the first is running joins it. */
export function tailorJob(profile: Profile, entry: QueueEntry, opts: { cover: boolean; fresh?: boolean }): Promise<Documents & { tailored: Tailored; reused: boolean }> {
  const running = inflight.get(entry.job.id);
  if (running && !opts.fresh) return running;
  const p = tailorJobNow(profile, entry, opts).finally(() => inflight.delete(entry.job.id));
  inflight.set(entry.job.id, p);
  return p;
}

async function tailorJobNow(profile: Profile, entry: QueueEntry, opts: { cover: boolean; fresh?: boolean }): Promise<Documents & { tailored: Tailored; reused: boolean }> {
  const have = opts.fresh ? null : documentsFor(entry.job.id, profile);
  if (have && (!opts.cover || have.cover)) {
    const saved = JSON.parse(readFileSync(have.json, "utf8")) as { tailored: Tailored };
    return { ...have, tailored: saved.tailored, reused: true };
  }
  const edits = profile.preferences.resumeEdits;
  const system = `${systemFor(edits)}\n\nThe candidate:\n${JSON.stringify(candidateContext(profile), null, 1)}`;
  const job = jobContext(entry);
  const posting = `${entry.job.company} ${entry.job.title} ${entry.job.description ?? ""}`;
  // A resume kept in the person's layout is told how long each of their bullets is, place by place.
  const layout = edits === "same_layout" ? layoutTargets(profile) : undefined;
  let prompt = JSON.stringify({ job, write_cover_letter: opts.cover, layout }, null, 1);
  const parse = (text: string) => shapedFor(edits, parseDraft(text), profile);
  let tailored = parse(await runWriter(prompt, system, { purpose: "tailor", jobId: entry.job.id }));
  if (DOCUMENTS.review) {
    // A second pass with fresh eyes, as a reviewer would read it: cuts filler, sharpens the opening, keeps every fact.
    const reviewed = JSON.stringify({ job, write_cover_letter: opts.cover, layout, draft_to_review: tailored, review_rules: reviewRules(edits) }, null, 1);
    tailored = parse(await runWriter(reviewed, system, { purpose: "tailor", jobId: entry.job.id }));
  }
  let claims = unsupportedClaims(tailored, profile, posting);
  let tells = machineTells(tailored);
  if (claims.length || tells.length) {
    prompt = JSON.stringify(
      {
        job,
        write_cover_letter: opts.cover,
        layout,
        ...(claims.length ? { remove_these_claims_the_facts_do_not_support: claims } : {}),
        ...(tells.length ? { rewrite_the_cover_letter_without: tells, how: "Say the same things the way the candidate talks: short, plain, first person, the register of the voice rules. Do not swap one stock phrase for another." } : {}),
        previous_draft: tailored,
      },
      null,
      1,
    );
    tailored = parse(await runWriter(prompt, system, { purpose: "tailor", jobId: entry.job.id }));
    claims = unsupportedClaims(tailored, profile, posting);
    if (claims.length) throw new Error(`the draft still claims what the profile does not say: ${claims.slice(0, 8).join(", ")}`);
    tells = machineTells(tailored);
    if (tells.length) throw new Error(`the cover letter still reads as machine-written: ${tells.slice(0, 5).join(", ")}`);
  }
  const dir = documentsDir(entry);
  mkdirSync(dir, { recursive: true });
  const resume = path.join(dir, "resume.pdf");
  let fitted = tailored;
  let keptOwnWords: number | undefined;
  if (edits === "same_layout") {
    // Every bullet takes the lines the person's own takes in its place, so the page looks like theirs and fits as theirs does.
    const laid = await fitLayout(tailored, profile, {
      measure: (t) => measureLines(resumeHtml(profile, t), resume),
      rewrite: async (t, off) => parse(await runWriter(JSON.stringify({ job, layout, previous_draft: t, fit_these_bullets: off.map(misfitForWriter(t)), how: FIT_HOW }, null, 1), system, { purpose: "tailor", jobId: entry.job.id })),
      supported: (s, text) => bulletClaims(profile, text, profile[s.section][s.entry]).length === 0,
    });
    fitted = laid.tailored;
    keptOwnWords = laid.kept;
    const pages = await printPdf(resumeHtml(profile, fitted), resume);
    if (pages > DOCUMENTS.resumePages) throw new Error(`the resume runs to ${pages} pages in the template even with every bullet the length of your own: check the template against your resume`);
  } else {
    // A resume over the page limit loses its last project bullets, then its last experience bullets, until it fits.
    for (let round = 0; round < 8; round++) {
      const pages = await printPdf(resumeHtml(profile, fitted), resume);
      if (pages <= DOCUMENTS.resumePages) break;
      const trimmed = trimOnce(fitted);
      if (!trimmed) break;
      fitted = trimmed;
    }
  }
  let cover: string | null = null;
  if (opts.cover && fitted.coverLetter) {
    cover = path.join(dir, "cover.pdf");
    await printPdf(coverHtml(profile, entry, fitted), cover);
  }
  writeFileSync(path.join(dir, "tailored.json"), JSON.stringify({ fingerprint: tailorFingerprint(profile), job: { id: entry.job.id, company: entry.job.company, title: entry.job.title, url: entry.job.url }, at: new Date().toISOString(), ...(keptOwnWords !== undefined ? { keptOwnWords } : {}), tailored: fitted }, null, 2));
  writeFileSync(path.join(dir, "resume.md"), resumeMarkdown(profile, fitted));
  const letter = fitted.coverLetter;
  return { dir, resume, cover, coverText: letter ? [letter.greeting, ...letter.paragraphs, letter.closing].join("\n\n") : null, json: path.join(dir, "tailored.json"), tailored: fitted, reused: false };
}

/**
 * A draft in the shape its mode allows. A rewritten resume keeps at most DOCUMENTS.maxBullets to an
 * entry; a lightly edited one keeps them all and the page decides. One kept in the person's layout
 * has the profile's entries and bullet counts, and a bullet whose claims are not its own entry's is
 * put back in the person's words.
 */
export function shapedFor(edits: ResumeEdits, t: Tailored, profile: Profile): Tailored {
  if (edits === "light") return t;
  if (edits === "same_layout") {
    const shaped = conformShape(t, profile);
    const own = (section: "experience" | "projects", i: number, j: number, b: string) => {
      const entry = profile[section][i];
      return entry && bulletClaims(profile, b, entry).length ? (entry.bullets[j] ?? b) : b;
    };
    return {
      ...shaped,
      experience: shaped.experience.map((e, i) => ({ ...e, bullets: e.bullets.map((b, j) => own("experience", i, j, b)) })),
      projects: shaped.projects.map((p, i) => ({ ...p, bullets: p.bullets.map((b, j) => own("projects", i, j, b)) })),
    };
  }
  const cap = <E extends { bullets: string[] }>(e: E) => ({ ...e, bullets: e.bullets.slice(0, DOCUMENTS.maxBullets) });
  return { ...t, experience: t.experience.map(cap), projects: t.projects.map(cap) };
}

/** How long each of the person's bullets is, place by place, for a resume kept in their layout. */
const layoutTargets = (profile: Profile) => ({
  experience: profile.experience.map((e) => ({ company: e.company, characters: e.bullets.map((b) => b.length) })),
  projects: profile.projects.map((p) => ({ name: p.name, characters: p.bullets.map((b) => b.length) })),
});

const FIT_HOW =
  "Rewrite only the bullets in fit_these_bullets and return the whole draft in the same JSON shape with every other bullet exactly as it was. A bullet with lines_wanted takes exactly that many lines on the page: about aim_characters characters, shorter when it runs over and longer when it falls short. A bullet with keep left out names or numbers the candidate's own bullet gives: put every one of them back, in about the same length. Never add what its own job or project does not say, and never fall back to weaker words.";

const misfitForWriter = (t: Tailored) => (m: Misfit) => {
  const e = t[m.section][m.entry] as { company?: string; name?: string } | undefined;
  const lines = m.linesWanted ? { lines_now: m.linesNow, lines_wanted: m.linesWanted, characters_now: m.text.length, aim_characters: m.own.length } : { characters_now: m.text.length, aim_characters: m.own.length };
  return { section: m.section, entry: e?.company ?? e?.name ?? "", bullet: m.bullet + 1, text: m.text, ...lines, ...(m.keep?.length ? { keep: m.keep } : {}) };
};

/** Drops one bullet: the last of the last project with more than one, else the last of the last job with more than one. */
export function trimOnce(t: Tailored): Tailored | null {
  for (let i = t.projects.length - 1; i >= 0; i--) {
    const p = t.projects[i];
    if (p && p.bullets.length > 1) return { ...t, projects: t.projects.map((x, j) => (j === i ? { ...x, bullets: x.bullets.slice(0, -1) } : x)) };
  }
  if (t.projects.length > 1) return { ...t, projects: t.projects.slice(0, -1) };
  for (let i = t.experience.length - 1; i >= 0; i--) {
    const e = t.experience[i];
    if (e && e.bullets.length > 1) return { ...t, experience: t.experience.map((x, j) => (j === i ? { ...x, bullets: x.bullets.slice(0, -1) } : x)) };
  }
  return null;
}

/** The resume as plain Markdown, next to the PDF, for reading and for pasting. */
export function resumeMarkdown(profile: Profile, t: Tailored): string {
  const lines = [`# ${profile.name.first} ${profile.name.last}`, t.headline, "", t.summary, "", `**Skills:** ${t.skills.join(", ")}`, "", "## Experience"];
  for (const e of t.experience) {
    const src = profile.experience.find((x) => x.company.toLowerCase().includes(e.company.toLowerCase()) || e.company.toLowerCase().includes(x.company.toLowerCase()));
    lines.push("", `**${e.title}**, ${e.company}${src ? ` (${prettyMonth(src.start)} to ${src.current ? "present" : prettyMonth(src.end)})` : ""}`);
    for (const b of e.bullets) lines.push(`- ${b}`);
  }
  if (t.projects.length) {
    lines.push("", "## Projects");
    for (const p of t.projects) {
      lines.push("", `**${p.name}**`);
      for (const b of p.bullets) lines.push(`- ${b}`);
    }
  }
  lines.push("", "## Education");
  for (const e of profile.education) lines.push(`- ${e.degree}, ${e.field}${e.minor ? `, minor in ${e.minor}` : ""}, ${e.school}, ${e.startYear} to ${e.status === "in_progress" ? "expected " : ""}${e.gradYear}`);
  return lines.join("\n") + "\n";
}
