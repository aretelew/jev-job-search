/**
 * The lists of postings the tool reads, by the tag a source writes on each job (`Job.source`, several
 * joined with "+"), and the kind of role each list holds. The sources take their tags from here and
 * the filters read the kinds, so a list renamed in one place cannot go quiet in the other.
 */
import { DISCOVER } from "../config.js";
import type { RoleLevel } from "../profile/schema.js";

/** The two Simplify lists, by the kind of role each holds. */
export const SIMPLIFY_LISTS = { internship: "simplify-internships", new_grad: "simplify-newgrad" } as const;

/** The README lists read, by tag. Every one of them lists internships only. */
export const README_LISTS = {
  "canadian-2027": DISCOVER.sources.canadianInternships2027,
  "vansh-2027": DISCOVER.sources.vanshSummer2027,
  "canada-summer-2027": DISCOVER.sources.canadaSummer2027,
};

/** The kind of role each list holds. A tag not here (a company board, a search) holds any kind. */
export const LIST_LEVELS: Readonly<Record<string, RoleLevel>> = {
  [SIMPLIFY_LISTS.internship]: "internship",
  [SIMPLIFY_LISTS.new_grad]: "new_grad",
  ...Object.fromEntries(Object.keys(README_LISTS).map((tag) => [tag, "internship" as const])),
};
