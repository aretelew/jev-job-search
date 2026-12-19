/**
 * A tailored resume kept in the person's own layout (resumeEdits "same_layout"). Every job, project
 * and bullet stays where the profile has it, and each bullet takes as many lines on the printed page
 * as the person's own bullet in that place. Lines are counted by Chrome on the page as printed, so
 * the PDF looks like the person's resume with different words in it.
 */
import { DOCUMENTS } from "../config.js";
import type { Profile } from "../profile/schema.js";
import { sameName, type Measured } from "./render.js";
import type { Tailored } from "./tailor.js";

/** A bullet's place: which list, which job or project in the profile's order, which bullet in it. */
export type Spot = { section: "experience" | "projects"; entry: number; bullet: number };
/**
 * A bullet the writer is asked to do again: it takes another number of lines than the person's own
 * in its place, or it left out names or numbers the person's own bullet gives (`keep`).
 */
export type Misfit = Spot & { text: string; own: string; linesWanted: number; linesNow: number; keep?: string[] };

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** The person's own resume as a draft: every job, project, bullet and skill as the profile holds them. */
export function ownResume(profile: Profile, draft: Pick<Tailored, "headline" | "summary">): Tailored {
  return {
    headline: draft.headline,
    summary: draft.summary,
    skills: [...profile.skills.languages, ...profile.skills.frameworks, ...profile.skills.tools],
    experience: profile.experience.map((e) => ({ company: e.company, title: e.title, bullets: [...e.bullets] })),
    projects: profile.projects.map((p) => ({ name: p.name, bullets: [...p.bullets] })),
    keywordsCovered: [],
    keywordsMissing: [],
  };
}

/**
 * A draft in the profile's shape: every job and project in the profile's order and under the
 * profile's own names, each with exactly as many bullets as the profile gives it. A bullet the
 * writer left out is the person's own; one it added is dropped.
 */
export function conformShape(t: Tailored, profile: Profile): Tailored {
  const bulletsFor = (own: string[], drafted: { bullets: string[] } | undefined) => own.map((b, i) => drafted?.bullets[i] ?? b);
  return {
    ...t,
    experience: profile.experience.map((e) => ({ company: e.company, title: e.title, bullets: bulletsFor(e.bullets, t.experience.find((d) => sameName(d.company, e.company))) })),
    projects: profile.projects.map((p) => ({ name: p.name, bullets: bulletsFor(p.bullets, t.projects.find((d) => sameName(d.name, p.name))) })),
  };
}

export const bulletAt = (t: Tailored, s: Spot): string => t[s.section][s.entry]?.bullets[s.bullet] ?? "";

export const withBullet = (t: Tailored, s: Spot, text: string): Tailored => ({
  ...t,
  [s.section]: t[s.section].map((e, i) => (i === s.entry ? { ...e, bullets: e.bullets.map((b, j) => (j === s.bullet ? text : b)) } : e)),
});

/**
 * The names and numbers in the person's own bullet that a rewrite of it left out: a tool, a product,
 * a team, a count. A rewrite may say the same work in new words, but a name the person put in their
 * bullet stays in it, since that is what a reader looks for.
 */
export function droppedNames(own: string, text: string): string[] {
  const now = norm(text).toLowerCase();
  const names = norm(own)
    .split(" ")
    .map((w) => w.replace(/^[("'\[]+|[)"',.:;!?\]]+$/g, ""))
    .filter((w, i) => (i > 0 && /^[A-Z][A-Za-z0-9+#.-]+$/.test(w)) || /\d/.test(w));
  return [...new Set(names)].filter((n) => !now.includes(n.toLowerCase().replace(/\+$/, "")));
}

const spotsOf = (t: Tailored): (Spot & { text: string })[] =>
  (["experience", "projects"] as const).flatMap((section) => t[section].flatMap((e, entry) => e.bullets.map((b, bullet) => ({ section, entry, bullet, text: norm(b) }))));

/**
 * Where a draft's printed lines differ from the person's own. The list items are compared in page
 * order, the template being the same: a bullet that differs is named with its place; any other item
 * (the skills line) that runs longer is reported as such. A template that does not print each bullet
 * as a list item cannot be held to its layout.
 */
export function misfits(t: Tailored, own: Tailored, ownLines: Measured, nowLines: Measured): { bullets: Misfit[]; otherLonger: boolean } {
  if (ownLines.length !== nowLines.length) throw new Error("the template does not print each bullet as a list item, so the resume's layout cannot be kept");
  const spots = spotsOf(t);
  const bullets: Misfit[] = [];
  let otherLonger = false;
  nowLines.forEach((now, i) => {
    const wanted = ownLines[i]?.lines ?? now.lines;
    if (now.lines === wanted) return;
    const spot = spots.find((s) => s.text === now.text);
    if (spot) bullets.push({ section: spot.section, entry: spot.entry, bullet: spot.bullet, text: bulletAt(t, spot), own: bulletAt(own, spot), linesWanted: wanted, linesNow: now.lines });
    else if (now.lines > wanted) otherLonger = true;
  });
  return { bullets, otherLonger };
}

export type LayoutDeps = {
  /** The lines each list item of a draft takes on the printed page. */
  measure: (t: Tailored) => Promise<Measured>;
  /** The writer's new draft, with the bullets that do not fit rewritten to fit. */
  rewrite: (t: Tailored, off: Misfit[]) => Promise<Tailored>;
  /** Whether every claim in a bullet is in the facts of its own job or project. */
  supported: (s: Spot, text: string) => boolean;
};

/**
 * Holds a draft to the person's own layout. Bullets that take more or fewer lines than the person's
 * own, or that left out a name or a number the person's own gives, are sent back to the writer for up
 * to DOCUMENTS.layoutRounds rounds. A rewritten bullet is taken only when its claims are its own
 * entry's and it leaves out no more of the person's names than before. A bullet that still does not
 * fit goes back to its last version that did, else to the person's own words, and a skills line that
 * runs longer loses skills from its end. `kept` counts the bullets left in the person's words.
 */
export async function fitLayout(draft: Tailored, profile: Profile, deps: LayoutDeps): Promise<{ tailored: Tailored; kept: number }> {
  const own = ownResume(profile, draft);
  const ownLines = await deps.measure(own);
  const key = (s: Spot) => `${s.section}/${s.entry}/${s.bullet}`;
  const lastFit = new Map<string, string>();
  let t = conformShape(draft, profile);
  const look = async () => {
    const off = misfits(t, own, ownLines, await deps.measure(t));
    const lines = new Set(off.bullets.map(key));
    const all = spotsOf(t).map((s) => ({ ...s, text: bulletAt(t, s) }));
    for (const s of all) if (!lines.has(key(s))) lastFit.set(key(s), s.text);
    const named: Misfit[] = all
      .filter((s) => !lines.has(key(s)))
      .map((s) => ({ ...s, own: bulletAt(own, s), keep: droppedNames(bulletAt(own, s), s.text) }))
      .filter((s) => s.keep.length)
      .map((s) => ({ ...s, linesWanted: 0, linesNow: 0 }));
    const lineOff = off.bullets.map((m) => ({ ...m, keep: droppedNames(m.own, m.text) }));
    return { ...off, bullets: lineOff, again: [...lineOff, ...named] };
  };
  let off = await look();
  for (let round = 0; round < DOCUMENTS.layoutRounds && off.again.length; round++) {
    const next = conformShape(await deps.rewrite(t, off.again), profile);
    for (const m of off.again) {
      const text = bulletAt(next, m);
      if (text && deps.supported(m, text) && droppedNames(m.own, text).length <= droppedNames(m.own, m.text).length) t = withBullet(t, m, text);
    }
    off = await look();
  }
  let kept = 0;
  if (off.bullets.length) {
    for (const m of off.bullets) {
      const back = lastFit.get(key(m));
      if (back === undefined) kept++;
      t = withBullet(t, m, back ?? m.own);
    }
    off = await look();
  }
  let longer = off.otherLonger;
  while (longer && t.skills.length > 3) {
    t = { ...t, skills: t.skills.slice(0, -1) };
    longer = misfits(t, own, ownLines, await deps.measure(t)).otherLonger;
  }
  if (longer) t = { ...t, skills: own.skills };
  return { tailored: t, kept };
}
