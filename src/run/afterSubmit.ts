/**
 * A form whose Submit was clicked and that now waits on the person: the board asked for an emailed
 * code, or a robot check, after the click. From the click on, the application may be with the
 * employer, so such a job is never filled or clicked again until a confirmation, `reconcile` or the
 * person settles it. These are the plain facts about that state; the run loop acts on them.
 */
import { applyUrlFor, type Job } from "../jobs/normalize.js";
import type { QueueEntry } from "../jobs/queue.js";

export const CODE_REASON = "the board emailed you a code to confirm a person is applying. The filled form is open in the tool's window";
export const ROBOT_REASON = "the site asks you to confirm you are not a robot. The filled form is open in the tool's window";
export const CLICKED_CODE_REASON = "Submit was clicked in the tool's window and the board emailed you a code to confirm a person is applying. The form is open there";

/** An emailed code is only ever asked for after Submit. */
export const waitsForCode = (e: QueueEntry) => e.status === "awaiting_user_action" && e.waitingFor === "human_code";

/**
 * A form waiting on the person after Submit was clicked on this attempt: an emailed code, or a robot
 * check that came after the click. A robot check at a sign-in or before Submit has no click.
 */
export const waitsAfterSubmit = (e: QueueEntry) => waitsForCode(e) || (e.status === "awaiting_user_action" && e.waitingFor === "robot_check" && e.clickedAt !== null);

/**
 * A check after Submit recorded before `clickedAt` was kept: the reason it was given is all that says
 * so. `sweep` notes the click on these once, and from then on they are like any other.
 */
export const clickBeforeClickedAt = (e: QueueEntry) =>
  e.clickedAt === null && (e.status === "awaiting_user_action" || e.status === "needs_review") && [CODE_REASON, ROBOT_REASON].some((r) => e.statusReason?.startsWith(r));

/** What settles a click whose tab is gone: only the employer's own email can say whether it arrived. */
export const settleByMail = (id: string, company: string) => `look for a confirmation email from ${company}, then run: npx jev mark ${id} --status applied, or --status queued to apply again`;

/** The origins a job's confirmation may show on: where its tab was kept, the posting, and its application form. */
export function sitesOf(tabUrl: string | undefined, entry: QueueEntry | undefined): string[] {
  const links = [tabUrl, entry?.job.url, entry ? applyUrlFor(entry.job as unknown as Job) : undefined];
  const origins = new Set<string>();
  for (const link of links) {
    try {
      if (link) origins.add(new URL(link).origin);
    } catch {
      /* a link that does not parse names no site */
    }
  }
  return [...origins];
}
