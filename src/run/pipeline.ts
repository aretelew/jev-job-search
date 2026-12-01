/**
 * The apply loop. Each job moves on its own through fill, resolve, the next
 * page if the form has one, and submit. Nothing waits for the batch: a form is
 * sent the moment it is ready, and its result is printed and recorded then.
 * Fills run side by side and paced per site, the writer takes a few forms at
 * a time, and submissions go one at a time with a pause per site.
 */
import { ACCOUNTS, RUN, writerName } from "../config.js";
import { accountGate, adapterFor, capabilityFor } from "../accounts/capability.js";
import { signedInNow } from "../accounts/gate.js";
import { ensureBrowser, sleep } from "../browser/cdp.js";
import { fillJob, nextPage, resolveJob, shouldAdvance } from "../browser/formRunner.js";
import { blockedReport, loadReport, saveReport, type FillReport } from "../browser/report.js";
import { closeJobTab, hasOpenTab, loadSession, mutateSession, pageFor, tabState } from "../browser/session.js";
import { checkJob, codePromptShowing, submitJob, watchForConfirmation } from "../browser/submit.js";
import { assist, notify, waitingWords } from "./assist.js";
import { logNotes } from "../answers/resolve.js";
import { JevClient } from "../jev/client.js";
import { applyUrlFor, hostIs, type Job } from "../jobs/normalize.js";
import { employerKey, loadQueue, mutateQueue, otherRolesHere, RUN_OWNED, sortEntries, updateEntry, type QueueEntry } from "../jobs/queue.js";
import { withStore } from "../util/store.js";
import { rememberWalledHost } from "../jobs/walled.js";
import { learn, loadKnowledge } from "../knowledge/sites.js";
import { loadRows, saveRows, takeHomeCell, upsertEntry } from "../log/csv.js";
import { loadProfile, type Profile } from "../profile/schema.js";
import { limiter, paced, spacer } from "../util/pace.js";
import { outcomeOf, UNKNOWN_REASON } from "./outcome.js";
import { documentPolicy, tailorJob } from "../documents/tailor.js";
import { printFill } from "./print.js";
import { liveDone, liveJobs, liveRecorded, liveStep } from "./live.js";

export type RunOptions = { submit: boolean; dry: boolean; fresh: boolean; quiet: boolean; fillOnly?: boolean; /** The person named these jobs and is there: a sign-in only they can do is waited for. */ waitAtSignIn?: boolean };

const asJob = (e: QueueEntry) => e.job as unknown as Job;
/** The profile as this one job sees it: with the answers the person gave for this job's own questions. */
const forJob = (profile: Profile, e: QueueEntry | null): Profile => (e?.answers?.length ? { ...profile, answers: [...profile.answers, ...e.answers] } : profile);
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

/**
 * The jobs a run works on: the given ids, or the best queued ones. A real run marks them in
 * progress; a rehearsal leaves the queue alone. A job that was sent, or whose Submit was clicked
 * with no confirmation seen, is refused: `resubmit` lets a sent one through on purpose, and nothing
 * lets an unconfirmed one through until it is settled.
 */
export function takeJobs(ids: string[], o: { count: number; dry: boolean; resubmit?: boolean }): QueueEntry[] {
  if (o.dry) {
    const { picked, refused } = pickJobs(loadQueue().entries, ids, o, accountGate());
    for (const r of refused) console.log(`${r.id}  not taken: ${r.why}`);
    return picked;
  }
  return mutateQueue((q) => {
    const { picked, refused } = pickJobs(q.entries, ids, o, accountGate());
    for (const r of refused) console.log(`${r.id}  not taken: ${r.why}`);
    // A new attempt starts with no click: `clickedAt` is set again only when Submit is clicked on this one.
    for (const e of picked) updateEntry(q, e.job.id, { status: "in_progress", statusReason: null, waitingFor: null, clickedAt: null, attempts: e.attempts + 1 });
    return picked;
  });
}

/**
 * Which of the queue's jobs a run may take, and which named ids it must refuse, with the reason. A
 * rehearsal sends nothing, so it may take any. `gate` speaks for the boards that want an account:
 * a job there is taken only when the tool may sign in today, and never more new accounts than the day allows.
 */
export function pickJobs(entries: QueueEntry[], ids: string[], o: { count: number; dry: boolean; resubmit?: boolean }, gate: (url: string) => string | null = () => null): { picked: QueueEntry[]; refused: { id: string; why: string }[] } {
  if (!ids.length) {
    const picked: QueueEntry[] = [];
    const perEmployer = new Map<string, number>();
    for (const e of sortEntries(entries.filter((x) => x.status === "queued"))) {
      if (picked.length >= o.count) break;
      // A job that must wait for another day stays in the queue, untouched.
      if (gate(e.job.url)) continue;
      // Several roles at one employer: a run takes a few and leaves the rest for another day.
      const key = employerKey(e.job.company);
      if ((perEmployer.get(key) ?? 0) >= RUN.perEmployerPerRun) continue;
      perEmployer.set(key, (perEmployer.get(key) ?? 0) + 1);
      picked.push(e);
    }
    return { picked: interleaveEmployers(picked), refused: [] };
  }
  const picked: QueueEntry[] = [];
  const refused: { id: string; why: string }[] = [];
  for (const id of ids) {
    const e = entries.find((x) => x.job.id === id);
    if (!e) throw new Error(`No queue entry ${id}`);
    const held = gate(e.job.url);
    if (held) refused.push({ id, why: held });
    else if (waitsAfterSubmit(e)) refused.push({ id, why: `Submit was clicked and the board's check waits for you in its tab. Return to it with: npx jev resume ${id}` });
    else if (o.dry) picked.push(e);
    else if (e.status === "submission_unknown") refused.push({ id, why: `Submit was clicked on this form before and no confirmation was seen. Settle it first: npx jev reconcile ${id}` });
    else if (e.status === "applied" && !o.resubmit) refused.push({ id, why: `already applied on ${e.appliedAt?.slice(0, 10) ?? "an earlier day"}. To send it again on purpose, add --resubmit` });
    else picked.push(e);
  }
  return { picked, refused };
}

/**
 * Keeps the order by score but never puts two jobs of one employer next to each other when another
 * employer's job can go between them. With one form at a time, that alone spreads an employer's
 * applications over several minutes; `employerGapMs` makes the gap a promise.
 */
export function interleaveEmployers(picked: QueueEntry[]): QueueEntry[] {
  const out: QueueEntry[] = [];
  const rest = [...picked];
  while (rest.length) {
    const last = out.at(-1);
    const at = last ? rest.findIndex((e) => employerKey(e.job.company) !== employerKey(last.job.company)) : 0;
    const [next] = rest.splice(at < 0 ? 0 : at, 1);
    if (next) out.push(next);
  }
  return out;
}

type RowExtra = Partial<Record<"What They Do" | "Why You're a Fit" | "Notes" | "Take-home", string>>;

/**
 * Records an outcome in the queue and in the record files, as one step under the store lock.
 * `more` adds fields worked out from the entry as it is at that moment, in the same write.
 */
export function record(id: string, status: QueueEntry["status"], reason: string | null, extra: RowExtra = {}, waitingFor: QueueEntry["waitingFor"] = null, more?: (before: QueueEntry) => Partial<QueueEntry>): QueueEntry {
  const e = withStore(() => {
    const e = mutateQueue((q) => {
      const before = q.entries.find((x) => x.job.id === id);
      return updateEntry(q, id, { status, statusReason: reason, waitingFor, ...(status === "applied" ? { appliedAt: new Date().toISOString() } : {}), ...(before && more ? more(before) : {}) });
    });
    saveRows(upsertEntry(loadRows(), e, extra));
    return e;
  });
  liveRecorded(id, status, reason);
  return e;
}

/** Records an application as sent. A take-home the form asked for goes into the record too, so takehome.csv lists it for the person. */
export function recordApplied(id: string): QueueEntry {
  let takeHome: { text: string; url: string } | undefined;
  try {
    takeHome = loadReport(id).takeHome?.[0];
  } catch {
    takeHome = undefined;
  }
  if (takeHome) console.log(`  take-home to do: ${takeHome.url}`);
  return record(id, "applied", null, takeHome ? { "Take-home": takeHomeCell(takeHome.url, takeHome.text) } : {});
}

/** Set when a fill was abandoned. Its page connection may still be open, so a command ends the process itself when it is done. */
let abandoned = false;
export const endIfAbandoned = () => {
  if (abandoned) process.exit(process.exitCode ?? 0);
};

/**
 * One go at a form, within RUN.fillTimeoutMs. A form that cannot be opened, or never settles, comes
 * back as blocked. A fill that runs out of time is stopped: its tab is closed, which fails every
 * call it was waiting on, and its signal keeps it from writing a plan or a report over the next attempt.
 */
async function fillOnce(jev: JevClient, profile: Profile, e: QueueEntry, dry = false): Promise<FillReport> {
  const attempt = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  liveStep(e.job.id, "opening", "Opening the form");
  const filling = fillJob(jev, forJob(profile, e), asJob(e), { signal: attempt.signal, dry });
  filling.catch(() => undefined);
  try {
    // A form behind a sign-in gets longer: the sign-in and its verification email take their own time.
    const limit = RUN.fillTimeoutMs + (adapterFor(applyUrlFor(asJob(e))) ? ACCOUNTS.signInBudgetMs : 0);
    const tooLong = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the form did not finish loading and filling in ${limit / 1000}s`)), limit);
    });
    return await Promise.race([filling, tooLong]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/did not finish loading/.test(message)) {
      attempt.abort(new Error("abandoned"));
      abandoned = true;
      await closeJobTab(e.job.id).catch(() => undefined);
      // The abandoned fill is given a moment to stop, so nothing of it is still running when the form is tried again.
      await Promise.race([filling.catch(() => undefined), sleep(RUN.abortGraceMs)]);
    }
    return saveReport(blockedReport(e.job, message));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A job the person named stopped at a sign-in only they can do. Its page is put in front, they are
 * told, and the run waits for the application to show. Nothing is typed for them. True once they
 * are signed in; false when the time ran out, and the job then waits for them as before.
 */
export async function waitedAtSignIn(e: QueueEntry, r: FillReport, o: { waitMs?: number; seen?: (id: string, url: string) => Promise<boolean> } = {}): Promise<boolean> {
  if (r.state !== "blocked" || r.auth?.status !== "awaiting_user_action" || r.auth.waitingFor !== "login") return false;
  const url = applyUrlFor(asJob(e));
  const seen =
    o.seen ??
    (async (id: string, at: string) => {
      const page = await pageFor(id);
      try {
        await page.bringToFront();
        return await signedInNow(page, at).catch(() => false);
      } finally {
        page.close();
      }
    });
  if (!o.seen && !(await hasOpenTab(e.job.id))) return false;
  const waitMs = o.waitMs ?? RUN.signInWaitMs;
  if (!o.seen) notify("jev-job-search needs you", `${e.job.company}: sign in, and the form is filled for you`);
  liveStep(e.job.id, "watching", "Waiting for you to sign in, in the tool's Chrome window");
  console.log(`${e.job.company} asks you to sign in. Its page is in front in the tool's Chrome window: sign in there yourself, and the run carries on. Waiting up to ${Math.round(waitMs / 60_000)} minutes.`);
  const deadline = Date.now() + waitMs;
  do {
    if (await seen(e.job.id, url).catch(() => false)) return true;
    await sleep(Math.min(ACCOUNTS.stepMs, Math.max(0, deadline - Date.now())));
  } while (Date.now() < deadline);
  return false;
}

/** A form whose values did not land on its first page is worth one more go: a page that loaded badly is often fine the second time. */
const worthAnotherGo = (r: FillReport) => r.state === "filled" && r.page === 1 && !r.stuck && r.failed.length > 0;

/**
 * Settles what JEV left open on the page a job's tab shows: from the answer memory, or by Claude. A writer error leaves the form as it was.
 * `inRun` names the jobs of this run, so the writer knows the candidate's other roles at the same employer.
 */
export async function resolvePage(jev: JevClient, profile: Profile, entry: QueueEntry | null, r: FillReport, fresh: boolean, inRun: ReadonlySet<string> = new Set()): Promise<FillReport> {
  try {
    const others = entry ? otherRolesHere(loadQueue().entries, entry, inRun) : [];
    return await resolveJob(forJob(profile, entry), entry, r.jobId, { jev, fresh, others });
  } catch (err) {
    return { ...r, ready: false, reason: `writer: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** True when a job waits at a sign-in and not at a filled form: its last report says so. */
function waitsAtSignIn(id: string): boolean {
  try {
    return !!loadReport(id).auth;
  } catch {
    return false;
  }
}

const CODE_REASON = "the board emailed you a code to confirm a person is applying. The filled form is open in the tool's window";
const ROBOT_REASON = "the site asks you to confirm you are not a robot. The filled form is open in the tool's window";
const CLICKED_CODE_REASON = "Submit was clicked in the tool's window and the board emailed you a code to confirm a person is applying. The form is open there";
/** An emailed code is only ever asked for after Submit. */
const waitsForCode = (e: QueueEntry) => e.status === "awaiting_user_action" && e.waitingFor === "human_code";
/**
 * A form waiting on the person after Submit was clicked on this attempt: an emailed code, or a robot
 * check that came after the click. A robot check at a sign-in or before Submit has no click.
 */
const waitsAfterSubmit = (e: QueueEntry) => waitsForCode(e) || (e.status === "awaiting_user_action" && e.waitingFor === "robot_check" && e.clickedAt !== null);
/**
 * A check after Submit recorded before `clickedAt` was kept: the reason it was given is all that says
 * so. `sweep` notes the click on these once, and from then on they are like any other.
 */
const clickBeforeClickedAt = (e: QueueEntry) =>
  e.clickedAt === null && (e.status === "awaiting_user_action" || e.status === "needs_review") && [CODE_REASON, ROBOT_REASON].some((r) => e.statusReason?.startsWith(r));

/** Keeps a job's tab for later, with why: it waits for the person, or for a confirmation. */
const keepTab = (id: string, state: "awaiting_user_action" | "awaiting_email_verification" | "submission_unknown") =>
  mutateSession((s) => {
    const tab = s[id];
    if (tab) s[id] = { ...tab, state, since: new Date().toISOString() };
  });

/**
 * Submissions to one site are spaced out, and only one form is being sent at any moment. A burst
 * from one person reads as a robot. A site known to answer bursts with an emailed code gets a longer pause.
 */
const perSite = spacer((site) => {
  const afterCode = Object.entries(loadKnowledge().sites).some(([host, s]) => s.emailsCode && host.endsWith(site)) ? RUN.submitGapAfterCodeMs : RUN.submitGapMs;
  const byHost = Object.entries(RUN.submitGapByHost).find(([host]) => site === host || site.endsWith("." + host))?.[1] ?? 0;
  return Math.max(afterCode, byHost);
});
/** Submissions to one employer are spaced further apart than submissions to one site. */
const perEmployer = spacer(RUN.employerGapMs);
const employerOf = (id: string) => {
  try {
    const e = loadQueue().entries.find((x) => x.job.id === id);
    return e ? employerKey(e.job.company) : id;
  } catch {
    return id;
  }
};
const oneAtATime = limiter(1);
const siteOf = (id: string) => {
  try {
    return hostOf(loadReport(id).url).split(".").slice(-2).join(".");
  } catch {
    return id;
  }
};

/**
 * Sends one ready form and records what the page became. True when the application went through.
 *
 * From the moment of the click the application may be with the employer, so the job is recorded as
 * unconfirmed first, and only then settled: sent, waiting on the person, refused, or positively not
 * sent. If anything fails after the click, it stays unconfirmed with its tab open, and it is never
 * filled or sent again until `reconcile` or the person settles it.
 */
export function submitAndRecord(jev: JevClient, id: string, force: boolean, keepOpen = false): Promise<boolean> {
  // Submissions are paced per employer and per site, so a ready form may wait here a while.
  liveStep(id, "submitting", "Ready. Waiting its turn to be sent (submissions are paced per site)");
  return perEmployer(employerOf(id), () => submitAndRecordOnSite(jev, id, force, keepOpen));
}

function submitAndRecordOnSite(jev: JevClient, id: string, force: boolean, keepOpen: boolean): Promise<boolean> {
  return perSite(siteOf(id), () =>
    oneAtATime(async () => {
      const entry = loadQueue().entries.find((e) => e.job.id === id);
      if (entry && waitsAfterSubmit(entry)) {
        console.log(`${id}  Submit was clicked and the board's check waits for you. Return to the original tab with: npx jev resume ${id}`);
        return false;
      }
      if (entry?.status === "submission_unknown") {
        console.log(`${id}  not confirmed. Settle the original submission first: npx jev reconcile ${id}`);
        return false;
      }
      if (await handOffClickedCode(id)) return false;
      let clicked = false;
      liveStep(id, "submitting", "Checking the required fields once more and clicking Submit");
      const close = async () => {
        if (!keepOpen) await closeJobTab(id);
      };
      try {
        const r = await submitJob(jev, id, {
          force,
          onClick: () => {
            clicked = true;
            record(id, "submission_unknown", UNKNOWN_REASON, {}, null, clickedNow);
            keepTab(id, "submission_unknown");
          },
        });
        console.log(`${id}  ${r.needsCode ? "needs your code" : r.humanCheck ? "needs you to pass a robot check" : r.state} (${r.confidence.toFixed(2)})  ${r.url}`);
        if (r.state === "submitted") {
          recordApplied(id);
          await close();
          return true;
        }
        if (r.needsCode || r.humanCheck) {
          // Only the person can pass a human check. The form stays open for them, they are told, and the run moves on.
          const waitingFor = r.needsCode ? "human_code" : "robot_check";
          const e = record(id, "awaiting_user_action", r.needsCode ? CODE_REASON : ROBOT_REASON, {}, waitingFor);
          keepTab(id, "awaiting_user_action");
          if (r.needsCode) learn(r.url, { emailsCode: true });
          assist(e.job, waitingFor, r.url);
          console.log(`  left open for you: ${waitingWords(waitingFor)}. Then run: npx jev resume`);
          return false;
        }
        if (r.refused) {
          // The company takes one application per person for now. Nothing to hold: the job is skipped with the board's own words.
          record(id, "skipped", "the board refused a second application: you recently applied to this company");
          console.log("  the board refused a second application to this company");
          await close();
          return false;
        }
        if (r.errors.length) console.log(`  errors: ${r.errors.join(" | ")}`);
        console.log(`  page: ${r.excerpt}`);
        if (r.state === "application_form" && (r.errors.length > 0 || r.formStillOpen)) {
          // The form is still there with its Submit control: the click did not send it.
          record(id, "needs_review", `not sent: the form is still open after Submit${r.errors.length ? ` (${r.errors.slice(0, 3).join("; ").slice(0, 160)})` : ""}`);
          await close();
          return false;
        }
        // Neither a confirmation nor the form: the application may or may not be with the employer.
        record(id, "submission_unknown", `${UNKNOWN_REASON}: the page became ${r.state}`);
        console.log(`  not confirmed. The tab stays open. To settle it: npx jev reconcile ${id}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (clicked) {
          console.log(`${id}  not confirmed: ${message}. The tab stays open. To settle it: npx jev reconcile ${id}`);
        } else {
          // Nothing was clicked: the form was not ready, or its tab is gone. It is listed for the person with the reason.
          console.log(`${id}  not sent: ${message}`);
          try {
            record(id, "needs_review", `not sent: ${message.slice(0, 200)}`);
          } catch {
            /* a job that is not in the queue has nothing to record */
          }
          await close().catch(() => undefined);
        }
      }
      return false;
    }),
  );
}

/**
 * Settles a job whose Submit was clicked with no confirmation seen, by reading what its tab shows
 * now. A confirmation records the application. The form itself, still open, means it was not sent.
 * Anything else, or no tab, proves nothing, and the job stays unconfirmed for the person to settle.
 */
export async function reconcile(jev: JevClient, id: string): Promise<"applied" | "not_sent" | "unknown"> {
  if (!(await hasOpenTab(id))) return "unknown";
  const r = await checkJob(jev, id);
  if (r.state === "submitted") {
    recordApplied(id);
    await closeJobTab(id);
    return "applied";
  }
  if (r.state === "application_form" && r.formStillOpen && !r.needsCode) {
    record(id, "needs_review", "not sent: the form is still open after Submit");
    await closeJobTab(id);
    return "not_sent";
  }
  return "unknown";
}

/**
 * Watches a form that waits on the person while they finish it, and records the application when
 * the confirmation shows. Nothing is typed or clicked.
 */
export async function resume(jev: JevClient, id: string, opts: { stop?: () => boolean; focus?: boolean; keepOpen?: boolean } = {}): Promise<"applied" | "still_waiting" | "gone" | "signed_in" | "retry" | "unconfirmed"> {
  const entry = loadQueue().entries.find((e) => e.job.id === id);
  const tab = await tabState(id);
  // A window too slow to list its tabs says nothing about this one: it is watched again next time.
  if (tab === "unknown") return "still_waiting";
  if (tab === "gone") {
    if (entry && waitsAfterSubmit(entry)) {
      await lostAfterSubmit(id);
      return "unconfirmed";
    }
    record(id, "needs_review", "the form that was left open for you is closed. Apply by hand, or run: npx jev apply " + id + " --submit");
    return "gone";
  }
  if (entry && waitsAtSignIn(id)) {
    // The job waits at a sign-in. Once the tab shows the application, the job goes back to the queue to be filled.
    const url = applyUrlFor(asJob(entry));
    const seen = async () => {
      const page = await pageFor(id);
      try {
        return await signedInNow(page, url).catch(() => false);
      } finally {
        page.close();
      }
    };
    if (await seen()) {
      record(id, "queued", null);
      return "signed_in";
    }
    // What the person did somewhere else (a link clicked in their own mail, a sign-out) never shows in this tab.
    // The sign-in is the only thing that can find it out, so it is run again, unless the account is paused.
    const elsewhere = entry.status === "awaiting_email_verification" || entry.waitingFor === "email_link" || entry.waitingFor === "login";
    if (elsewhere && capabilityFor(url)?.verdict === "can") {
      record(id, "queued", null);
      return "retry";
    }
    const deadline = Date.now() + RUN.resumeWaitMs;
    while (Date.now() < deadline && !opts.stop?.()) {
      await sleep(ACCOUNTS.stepMs);
      if (await seen()) {
        record(id, "queued", null);
        return "signed_in";
      }
    }
    return "still_waiting";
  }
  if ((await watchForConfirmation(jev, id, { timeoutMs: RUN.resumeWaitMs, origins: sitesOf(id, entry), focus: opts.focus !== false, ...(opts.stop ? { stop: opts.stop } : {}) })) === "submitted") {
    recordApplied(id);
    if (!opts.keepOpen) await closeJobTab(id);
    return "applied";
  }
  if (entry && waitsAfterSubmit(entry) && (await tabState(id)) === "gone") {
    await lostAfterSubmit(id);
    return "unconfirmed";
  }
  return "still_waiting";
}

/** The origins a job's confirmation may show on: where its tab was kept, the posting, and its application form. */
function sitesOf(id: string, entry: QueueEntry | undefined): string[] {
  const links = [loadSession()[id]?.url, entry?.job.url, entry ? applyUrlFor(asJob(entry)) : undefined];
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

const clickedNow = () => ({ clickedAt: new Date().toISOString() });

/** What settles a click whose tab is gone: only the employer's own email can say whether it arrived. */
const settleByMail = (id: string, company: string) => `look for a confirmation email from ${company}, then run: npx jev mark ${id} --status applied, or --status queued to apply again`;

async function lostAfterSubmit(id: string): Promise<void> {
  const company = loadQueue().entries.find((e) => e.job.id === id)?.job.company ?? "the employer";
  const reason = `the board's check followed Submit, but its tab is gone and no confirmation was seen. To settle it, ${settleByMail(id, company)}`;
  record(id, "submission_unknown", reason);
  await closeJobTab(id);
}

/**
 * Notes the click on a check after Submit recorded before `clickedAt` was kept, at its last change,
 * the nearest time on record. One an older run already expired is unconfirmed from then on.
 */
async function noteOldClick(e: QueueEntry): Promise<QueueEntry> {
  const clicked = mutateQueue((q) => updateEntry(q, e.job.id, { clickedAt: e.updatedAt }));
  if (e.status !== "needs_review") return clicked;
  await lostAfterSubmit(e.job.id);
  return loadQueue().entries.find((x) => x.job.id === e.job.id) ?? clicked;
}

/**
 * A form whose tab already shows the board's prompt for an emailed code was sent with Submit, most
 * likely by the person. It is handed to them like one the tool sent, and Submit is never clicked again.
 */
async function handOffClickedCode(id: string): Promise<boolean> {
  if (!(await codePromptShowing(id))) return false;
  record(id, "awaiting_user_action", CLICKED_CODE_REASON, {}, "human_code", clickedNow);
  keepTab(id, "awaiting_user_action");
  console.log(`${id}  Submit was clicked in its tab and the board asks for the emailed code. Enter it there, then: npx jev resume ${id}`);
  return true;
}

/**
 * After an interactive sending run, watch its emailed challenges together without moving focus between tabs.
 * `stop` ends the watch early; the forms stay open and waiting.
 */
export async function watchEmailChallenges(jev: JevClient, ids: string[], opts: { keepOpen?: boolean; stop?: () => boolean } = {}): Promise<string[]> {
  const waiting = loadQueue().entries.filter((e) => ids.includes(e.job.id) && waitsForCode(e));
  if (!waiting.length) return [];
  console.log(`Watching ${waiting.length} form(s) for up to ${Math.round(RUN.resumeWaitMs / 60_000)} minutes. Enter the emailed code in each form to finish.`);
  const outcomes = await Promise.all(waiting.map(async (e) => {
    const id = e.job.id;
    const outcome = await resume(jev, id, { focus: false, keepOpen: !!opts.keepOpen, ...(opts.stop ? { stop: opts.stop } : {}) }).catch(() => "still_waiting" as const);
    if (outcome === "applied") console.log(`${e.job.company}: sent and recorded.`);
    else if (outcome === "unconfirmed") console.log(`${e.job.company}: the tab closed before confirmation. To settle it, ${settleByMail(id, e.job.company)}`);
    else console.log(`${e.job.company}: still waiting. Return to the form with: npx jev resume ${id}`);
    return outcome === "applied" ? [id] : [];
  }));
  return outcomes.flat();
}

/**
 * After a sending run, watches the forms that wait for an emailed code, only when a person is at the
 * terminal: a scheduled or scripted run, or one asked for --json, says where the forms are and ends.
 * Enter stops the watch; the forms stay open for `resume`.
 */
export async function watchIfInteractive(jev: JevClient, ids: string[], o: { keepOpen?: boolean; json?: boolean } = {}, tty = !!process.stdin.isTTY): Promise<string[]> {
  if (!tty || o.json) return [];
  let stop = false;
  const onKey = () => (stop = true);
  process.stdin.on("data", onKey);
  try {
    if (loadQueue().entries.some((e) => ids.includes(e.job.id) && waitsForCode(e))) console.log("Press Enter here to stop watching. The forms stay open: npx jev resume");
    return await watchEmailChallenges(jev, ids, { keepOpen: !!o.keepOpen, stop: () => stop });
  } finally {
    process.stdin.off("data", onKey);
    process.stdin.pause();
  }
}

/**
 * Tidies what an interrupted run left: a job a run owned, with no run alive, goes back to the queue
 * if its tab is gone; a form kept open for the person longer than any session lasts goes to the by-hand list.
 */
export async function sweep(): Promise<void> {
  const session = loadSession();
  const old = Date.now() - RUN.waitingExpiryHours * 60 * 60_000;
  const q = loadQueue();
  for (const seen of q.entries) {
    const e = clickBeforeClickedAt(seen) ? await noteOldClick(seen) : seen;
    const tab = session[e.job.id];
    if (RUN_OWNED.includes(e.status)) {
      // A form left filled whose tab now asks for the emailed code was sent by the person: it is theirs to finish, never filled again.
      if (!tab || (await tabState(e.job.id)) === "gone") record(e.job.id, "queued", null);
      else if (e.status === "in_progress") await handOffClickedCode(e.job.id);
    } else if (waitsAfterSubmit(e)) {
      if (!tab || (await tabState(e.job.id)) === "gone") await lostAfterSubmit(e.job.id);
    } else if ((e.status === "awaiting_user_action" || e.status === "awaiting_email_verification") && (!tab || Date.parse(tab.since ?? "") < old || !(await hasOpenTab(e.job.id)))) {
      record(e.job.id, "needs_review", `${e.statusReason ?? "it waited for you"}. It was left open too long and is closed now: apply by hand`);
      await closeJobTab(e.job.id).catch(() => undefined);
    }
  }
}

/**
 * Fills the two sheet cells a person would otherwise write by hand, for every job just applied to.
 * A form Claude resolved already carries its note. The rest are written in one writer call.
 */
export async function noteApplied(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const entries = loadQueue().entries.filter((e) => ids.includes(e.job.id));
  const notes = new Map<string, { whatTheyDo: string; whyFit: string }>();
  for (const e of entries) {
    try {
      const n = loadReport(e.job.id).resolution?.note;
      if (n && (n.what_they_do || n.why_fit)) notes.set(e.job.id, { whatTheyDo: n.what_they_do, whyFit: n.why_fit });
    } catch {
      /* no report: the batch call below covers it */
    }
  }
  for (const [id, n] of await logNotes(loadProfile(), entries.filter((e) => !notes.has(e.job.id)))) notes.set(id, n);
  // The writer took a while: the rows are written from the queue as it is now, not as it was before the call.
  withStore(() => {
    const now = new Map(loadQueue().entries.map((e) => [e.job.id, e]));
    let rows = loadRows();
    for (const id of ids) {
      const e = now.get(id);
      const n = notes.get(id);
      if (e && n && (n.whatTheyDo || n.whyFit)) rows = upsertEntry(rows, e, { "What They Do": n.whatTheyDo, "Why You're a Fit": n.whyFit });
    }
    saveRows(rows);
  });
}

/** True when a page still has boxes that did not take their value, and they are not the same ones, for the same reasons, as a round before. */
export function askAgain(r: FillReport, seen: Set<string>): boolean {
  if (r.state !== "filled" || r.stuck || !r.failed.length || r.resolution?.verdict === "skip") return false;
  const now = r.failed.map((f) => `${f.selector}|${f.why}`).sort().join("\n");
  if (seen.has(now)) return false;
  seen.add(now);
  return true;
}

/** Takes a form from its filled first page to its last: each page resolved, then the form's own Next. */
async function walk(jev: JevClient, profile: Profile, e: QueueEntry, first: FillReport, o: RunOptions, inRun: ReadonlySet<string>): Promise<FillReport> {
  let r = first;
  for (;;) {
    // A form that could not be opened has nothing to resolve.
    if (r.state !== "filled") return r;
    const open = r.drafts.length + r.reviews.length + r.failed.length;
    if (open) liveStep(e.job.id, "writing", `Page ${r.page}: ${writerName().name} is answering ${open} open question${open === 1 ? "" : "s"}`, r.page);
    r = await resolvePage(jev, profile, e, r, o.fresh, inRun);
    // What did not take its value goes back to the writer with the reason (a list that has no such choice, a box that
    // shows something else), instead of the form being given up. It stops when a round changes nothing.
    const seen = new Set<string>();
    for (let round = 1; round < RUN.resolveRounds && askAgain(r, seen); round++) {
      if (!o.quiet) console.log(`${e.job.company}: ${r.failed.length} box(es) did not take their value. Asking Claude how to answer them (round ${round + 1}).`);
      liveStep(e.job.id, "writing", `Page ${r.page}: ${r.failed.length} box(es) did not take their value, asking again (round ${round + 1})`, r.page);
      r = await resolvePage(jev, profile, e, r, true, inRun);
    }
    if (!shouldAdvance(r)) return r;
    liveStep(e.job.id, "next_page", `Page ${r.page} done, going to page ${r.page + 1}`, r.page + 1);
    r = await nextPage(jev, forJob(profile, e), asJob(e), { dry: o.dry });
  }
}

/** A job whose run threw: said on the console and on the live panel, and the other jobs go on. */
function stopped(e: QueueEntry, err: unknown): void {
  const why = err instanceof Error ? err.message : String(err);
  console.log(`${e.job.id}  ${why}`);
  liveDone(e.job.id, "failed", `Stopped: ${why}`);
}

/** Records what became of one job, and sends its form when it is ready and sending was asked for. True when the application went through. */
async function settle(jev: JevClient, r: FillReport, o: RunOptions): Promise<boolean> {
  const outcome = outcomeOf(r, RUN.maxPages);
  // What this form taught about its site: how many pages it has, and whether it ended ready. A rehearsal teaches the same.
  if (r.state === "filled" && !o.fillOnly) learn(r.url, { pages: r.page, form: { ready: outcome.action === "send" } });
  // A rehearsal or a fill-only run records nothing: the live panel is told what would have happened.
  if (o.dry || o.fillOnly) {
    if (outcome.action === "send") liveDone(r.jobId, "ready", `Ready to send${o.dry ? ". A rehearsal, so nothing was sent" : ". Filled only, not sent"}`);
    else liveDone(r.jobId, "rehearsed", `Would be left for you${outcome.reason ? `: ${outcome.reason}` : ""}`);
    if (o.dry) await closeJobTab(r.jobId);
    return false;
  }
  if (outcome.action === "send") {
    if (o.submit) return submitAndRecord(jev, r.jobId, false);
    liveDone(r.jobId, "ready", "Filled and ready. This run does not send, so it waits for: npx jev submit");
    return false;
  }
  const rec = record(r.jobId, outcome.action, outcome.reason, {}, outcome.waitingFor ?? null);
  if (outcome.action === "awaiting_user_action" || outcome.action === "awaiting_email_verification") {
    // A sign-in only the person can finish: the page stays open for them, they are told, and the run moves on.
    const waitingFor = outcome.waitingFor ?? (outcome.action === "awaiting_email_verification" ? "email_link" : "unknown");
    keepTab(r.jobId, outcome.action);
    assist(rec.job, waitingFor, r.url);
    console.log(`  left open for you: ${waitingWords(waitingFor)}. Then run: npx jev resume`);
    return false;
  }
  if (outcome.rememberSite) rememberWalledHost(rec.job.url);
  // A form the tool cannot finish is closed in a sending run: it is on the by-hand list with its link.
  if (outcome.action !== "needs_review" || o.submit) await closeJobTab(r.jobId);
  return outcome.action === "applied";
}

export async function pipeline(entries: QueueEntry[], o: RunOptions): Promise<{ reports: FillReport[]; sent: string[] }> {
  const profile = loadProfile();
  const jev = new JevClient();
  await ensureBrowser();
  const writer = limiter(RUN.writerConcurrency);
  const reports = new Array<FillReport>(entries.length);
  const sent: string[] = [];
  const after: Promise<void>[] = [];
  /** Jobs to fill once more when the rest are done, each with the window to itself. */
  const again: QueueEntry[] = [];
  const inRun = new Set(entries.map((e) => e.job.id));
  liveJobs(entries);
  const finish = async (e: QueueEntry, r: FillReport) => {
    reports[entries.indexOf(e)] = r;
    if (!o.quiet) printFill(r);
    if (await settle(jev, r, o)) sent.push(r.jobId);
  };
  // The documents for the next job are written while this one is being filled, so one job at a time stays quick.
  const prefetch = (i: number) => {
    const next = entries[i + 1];
    const policy = documentPolicy();
    if (!next || !(policy.resume || policy.cover) || o.dry) return;
    tailorJob(profile, next, { cover: policy.cover }).catch(() => undefined);
  };
  await paced(entries, (e) => hostOf(applyUrlFor(asJob(e))), async (e) => {
    prefetch(entries.indexOf(e));
    let first = await fillOnce(jev, profile, e, o.dry);
    // Signed in by the person, the form is opened again and filled.
    if (o.waitAtSignIn && (await waitedAtSignIn(e, first))) first = await fillOnce(jev, profile, e, o.dry);
    reports[entries.indexOf(e)] = first;
    const rest = (async () => {
      const r = o.fillOnly ? first : await writer(() => walk(jev, profile, e, first, o, inRun));
      if (RUN.fillAttempts > 1 && worthAnotherGo(r)) again.push(e);
      else await finish(e, r);
    })().catch((err) => stopped(e, err));
    // One job at a time (RUN.fillConcurrency 1) means each job goes from fill to submit before the next opens. With more
    // tabs, a site that saves every field to its server (Ashby) still gets that, since it drops saves from several forms at
    // once; elsewhere the rest of a job's path does not hold a fill slot and the next form starts filling now.
    if (RUN.fillConcurrency === 1 || RUN.gentleHosts.some((h) => hostIs(hostOf(applyUrlFor(asJob(e))), h))) await rest;
    else after.push(rest);
    return first;
  });
  await Promise.all(after);
  // Some boxes only take a value while their tab keeps the window: a phone box on a page that is still loading its own
  // checker, for one. With five forms side by side no tab keeps it for long. These forms are filled again, one at a time.
  for (const e of again) {
    liveStep(e.job.id, "waiting", "Some values did not stick. It is filled once more when the others are done");
    try {
      const first = await fillOnce(jev, profile, e, o.dry);
      await finish(e, o.fillOnly ? first : await walk(jev, profile, e, first, o, inRun));
    } catch (err) {
      stopped(e, err);
    }
  }
  return { reports, sent };
}
