/**
 * How the candidate came to a job, as a form's list words it. Shared by the planner (mapForm), which
 * chooses the answer, and the filler (browser/fill), which may meet a heading the planner could not see.
 */

/** A source that names nobody: a posting online, the employer's own site, or other. Matched on lower-case words, the employer's name read as "company". */
const GENERIC_SOURCE = /^(?:other(?: source)?|online|internet|web|website|search engine|(?:online|internet) (?:search|posting|listing|ad|advertisement)s?|(?:(?:online|internet) )?job (?:board|posting|post|site|listing|ad|advertisement|search)(?: engine| website| site)?s?|(?:company|corporate|employer)(?: s)? (?:web ?site|careers?(?: web ?site| site| page| portal)?)|careers? (?:web ?site|site|page|portal)|company)$/;

/** A source's words, lower case, with "&" read as "and" and everything else that is not a letter or a digit as a space. */
export const sourceWords = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();

/** True for a source that names nobody (GENERIC_SOURCE), the employer's own name read as "company". */
export function namesNobody(source: string, employer: string): boolean {
  const w = sourceWords(source);
  const company = sourceWords(employer);
  return GENERIC_SOURCE.test(company ? w.replace(company, "company").trim() : w);
}
