import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hasOpenTab, loadSession, closeJobTab, mutateSession, openTabIds, pageFor, tabState, type TabState } from "../src/browser/session.js";
import { codePromptShowing, submitJob, watchForConfirmation } from "../src/browser/submit.js";
import { loadPlan } from "../src/browser/report.js";
import type { Page } from "../src/browser/cdp.js";
import { decidePageState } from "../src/forms/pageState.js";
import { assist } from "../src/run/assist.js";
import { JevClient } from "../src/jev/client.js";
import { entryFor, loadQueue, saveQueue, type QueueEntry } from "../src/jobs/queue.js";
import { jobId } from "../src/jobs/normalize.js";
import { pickJobs, resume, submitAndRecord, sweep, takeJobs, watchEmailChallenges } from "../src/run/pipeline.js";

vi.mock("../src/config.js", async (importOriginal) => {
  const config = await importOriginal<typeof import("../src/config.js")>();
  const dir = mkdtempSync(path.join(tmpdir(), "jev-email-handoff-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  return {
    ...config,
    // No pause between two submissions in a test: the pacing is tested elsewhere.
    RUN: { ...config.RUN, submitGapMs: 0, submitGapAfterCodeMs: 0, employerGapMs: 0 },
    PATHS: {
      ...config.PATHS,
      queue: path.join(dir, "queue.json"),
      runs: dir,
      applications: path.join(dir, "all.csv"),
      applied: path.join(dir, "applied.csv"),
      manual: path.join(dir, "manual.csv"),
      takehome: path.join(dir, "takehome.csv"),
    },
  };
});
vi.mock("../src/browser/session.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/browser/session.js")>(),
  hasOpenTab: vi.fn(),
  tabState: vi.fn(),
  openTabIds: vi.fn(),
  mutateSession: vi.fn(),
  loadSession: vi.fn(),
  closeJobTab: vi.fn(),
  install: vi.fn(),
  pageFor: vi.fn(),
}));
vi.mock("../src/browser/submit.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/browser/submit.js")>(),
  watchForConfirmation: vi.fn(),
  codePromptShowing: vi.fn(),
  submitJob: vi.fn(),
}));
vi.mock("../src/browser/report.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/browser/report.js")>(),
  loadPlan: vi.fn(),
}));
vi.mock("../src/forms/pageState.js", () => ({ decidePageState: vi.fn() }));
// The person is told through `assist`; a test only checks that it would be.
vi.mock("../src/run/assist.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/run/assist.js")>(),
  assist: vi.fn(),
}));

const url = (n: number) => `https://boards.greenhouse.io/example/jobs/${n}`;
const code = jobId(url(1));
const entry = (n: number, over: Partial<QueueEntry> = {}): QueueEntry => ({
  ...entryFor({ id: jobId(url(n)), source: "test", title: "Intern", company: "Example", ats: "greenhouse", url: url(n), locations: [], postedAt: null, terms: [], sponsorship: "unknown", degrees: [], category: null }, null, null),
  status: "awaiting_user_action",
  waitingFor: "human_code",
  ...over,
});
const seed = (...entries: QueueEntry[]) => saveQueue({ version: 1, generatedAt: "", entries });
const jev = new JevClient({ apiKey: "test-key" });
/** The window's tabs as one job sees them and as a sweep reads them all at once, the same in both. */
const tabs = (state: TabState) => {
  vi.mocked(tabState).mockResolvedValue(state);
  vi.mocked(openTabIds).mockResolvedValue(state === "unknown" ? null : new Set(state === "open" ? ["tab"] : []));
};

describe("an emailed human check after Submit", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(hasOpenTab).mockResolvedValue(true);
    tabs("open");
    vi.mocked(codePromptShowing).mockResolvedValue(false);
    vi.mocked(closeJobTab).mockResolvedValue(undefined);
    vi.mocked(loadSession).mockReturnValue({ [code]: { targetId: "tab", url: url(1), since: new Date(0).toISOString() } });
  });

  it("watches only the requested challenged forms and records a confirmation", async () => {
    seed(entry(1), entry(2), entry(3, { waitingFor: "login" }));
    vi.mocked(watchForConfirmation).mockResolvedValue("submitted");
    expect(await watchEmailChallenges(jev, [code, jobId(url(3))])).toEqual([code]);
    expect(watchForConfirmation).toHaveBeenCalledTimes(1);
    expect(loadQueue().entries.map((e) => e.status)).toEqual(["applied", "awaiting_user_action", "awaiting_user_action"]);
    expect(closeJobTab).toHaveBeenCalledWith(code);
  });

  it("leaves the original tab and waiting state intact after the watcher times out", async () => {
    seed(entry(1));
    vi.mocked(watchForConfirmation).mockResolvedValue("gave_up");
    expect(await watchEmailChallenges(jev, [code])).toEqual([]);
    expect(loadQueue().entries[0]?.status).toBe("awaiting_user_action");
    expect(closeJobTab).not.toHaveBeenCalled();
  });

  it("watches the page without reading inputs and recognizes the confirmation after the prompt clears", async () => {
    const submit = await vi.importActual<typeof import("../src/browser/submit.js")>("../src/browser/submit.js");
    const evaluate = vi.fn().mockResolvedValueOnce("Enter the security code").mockResolvedValueOnce(url(1))
      .mockResolvedValueOnce("Thank you for applying").mockResolvedValueOnce(url(1));
    const page = { evaluate, close: vi.fn(), bringToFront: vi.fn() };
    vi.mocked(pageFor).mockResolvedValue(page as unknown as Page);
    vi.mocked(decidePageState).mockImplementation(async (_jev, text) => {
      expect(text).toBe("Thank you for applying");
      return { state: "submitted", confidence: 1, probabilities: {}, hasApplyButton: 0, hasMorePages: 0, requiresReferences: 0, requiresCoverLetter: 0 };
    });
    vi.useFakeTimers();
    try {
      const result = submit.watchForConfirmation(jev, code, { timeoutMs: 10_000, origins: [new URL(url(1)).origin], focus: false });
      await vi.runAllTimersAsync();
      expect(await result).toBe("submitted");
      expect(decidePageState).toHaveBeenCalledTimes(1);
      expect(evaluate.mock.calls).toEqual([
        ["window.__awj.pageText()"], ["location.href"],
        ["window.__awj.pageText()"], ["location.href"],
      ]);
      expect(page.bringToFront).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a live tab past the expiry window and protects the submission after it disappears", async () => {
    seed(entry(1));
    await sweep();
    expect(loadQueue().entries[0]?.status).toBe("awaiting_user_action");
    expect(closeJobTab).not.toHaveBeenCalled();
    expect(pickJobs(loadQueue().entries, [code], { count: 1, dry: false }).picked).toEqual([]);
    tabs("unknown");
    await sweep();
    expect(loadQueue().entries[0]?.status).toBe("awaiting_user_action");
    tabs("gone");
    await sweep();
    expect(loadQueue().entries[0]?.status).toBe("submission_unknown");
  });

  it("protects a code challenge expired by an older run", async () => {
    seed(entry(1, {
      status: "needs_review",
      waitingFor: null,
      statusReason: "the board emailed you a code to confirm a person is applying. The filled form is open in the tool's window. It was left open too long and is closed now: apply by hand",
    }));
    vi.mocked(loadSession).mockReturnValue({});
    await sweep();
    expect(loadQueue().entries[0]?.status).toBe("submission_unknown");
    expect(pickJobs(loadQueue().entries, [code], { count: 1, dry: false }).picked).toEqual([]);
  });

  it("never judges a page on another site, so mail or a search in the tab is not read as a confirmation", async () => {
    const submit = await vi.importActual<typeof import("../src/browser/submit.js")>("../src/browser/submit.js");
    const evaluate = vi.fn().mockResolvedValueOnce("Inbox: Your security code is waiting").mockResolvedValueOnce("https://mail.example.com/inbox")
      .mockResolvedValueOnce("Thanks! Your application was received").mockResolvedValueOnce("https://mail.example.com/message");
    vi.mocked(pageFor).mockResolvedValue({ evaluate, close: vi.fn(), bringToFront: vi.fn() } as unknown as Page);
    vi.useFakeTimers();
    try {
      const result = submit.watchForConfirmation(jev, code, { timeoutMs: 1_000, origins: [new URL(url(1)).origin], focus: false });
      await vi.runAllTimersAsync();
      expect(await result).toBe("gave_up");
      expect(decidePageState).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks the window for its tabs once in a sweep, however many forms wait", async () => {
    seed(entry(1), entry(2), entry(3));
    await sweep();
    expect(openTabIds).toHaveBeenCalledTimes(1);
  });

  it("tells a tab that is gone from one the window could not list", async () => {
    const session = await vi.importActual<typeof import("../src/browser/session.js")>("../src/browser/session.js");
    const kept = { [code]: { targetId: "tab", url: url(1) } };
    expect(session.tabStateIn(code, new Set(["tab"]), kept)).toBe("open");
    expect(session.tabStateIn(code, new Set(), kept)).toBe("gone");
    expect(session.tabStateIn(code, null, kept)).toBe("unknown");
    expect(session.tabStateIn(code, null, {})).toBe("gone");
  });

  it("does not give a live tab up when the window is only slow to list its tabs", async () => {
    seed(entry(1));
    tabs("unknown");
    expect(await resume(jev, code)).toBe("still_waiting");
    expect(loadQueue().entries[0]?.status).toBe("awaiting_user_action");
    expect(closeJobTab).not.toHaveBeenCalled();
    tabs("gone");
    expect(await resume(jev, code)).toBe("unconfirmed");
    expect(loadQueue().entries[0]?.status).toBe("submission_unknown");
  });
});

describe("a robot check after Submit", () => {
  const robotAfterSubmit = () => entry(1, { waitingFor: "robot_check", clickedAt: "2026-12-01T12:00:00.000Z", statusReason: "the site asks you to confirm you are not a robot. The filled form is open in the tool's window" });

  beforeEach(() => {
    vi.resetAllMocks();
    tabs("open");
    vi.mocked(hasOpenTab).mockResolvedValue(true);
    vi.mocked(codePromptShowing).mockResolvedValue(false);
    vi.mocked(loadSession).mockReturnValue({ [code]: { targetId: "tab", url: url(1), since: new Date(0).toISOString() } });
  });

  it("is never filled or clicked again, and is not given up after half a day", async () => {
    seed(robotAfterSubmit());
    expect(pickJobs(loadQueue().entries, [code], { count: 1, dry: false }).picked).toEqual([]);
    expect(await submitAndRecord(jev, code, false, false)).toBe(false);
    expect(submitJob).not.toHaveBeenCalled();
    await sweep();
    expect(loadQueue().entries[0]?.status).toBe("awaiting_user_action");
  });

  it("is unconfirmed once its tab is gone, and so is one an older run expired", async () => {
    seed(robotAfterSubmit());
    tabs("gone");
    expect(await resume(jev, code)).toBe("unconfirmed");
    expect(loadQueue().entries[0]?.status).toBe("submission_unknown");
    seed(entry(1, { status: "needs_review", waitingFor: null, statusReason: "the site asks you to confirm you are not a robot. The filled form is open in the tool's window. It was left open too long and is closed now: apply by hand" }));
    await sweep();
    expect(loadQueue().entries[0]?.status).toBe("submission_unknown");
  });

  it("recorded before the click time was kept is noted as a click by the sweep, and then protected", async () => {
    seed({ ...robotAfterSubmit(), clickedAt: null, updatedAt: "2026-11-30T20:00:00.000Z" });
    expect(pickJobs(loadQueue().entries, [code], { count: 1, dry: false }).picked).toHaveLength(1);
    await sweep();
    expect(loadQueue().entries[0]).toMatchObject({ status: "awaiting_user_action", clickedAt: "2026-11-30T20:00:00.000Z" });
    expect(pickJobs(loadQueue().entries, [code], { count: 1, dry: false }).picked).toEqual([]);
  });

  it("from an earlier attempt does not make a new attempt's sign-in check look like one", async () => {
    seed({ ...robotAfterSubmit(), status: "queued", waitingFor: null });
    const { picked } = pickJobs(loadQueue().entries, [code], { count: 1, dry: false });
    expect(picked).toHaveLength(1);
    seed({ ...robotAfterSubmit(), clickedAt: null, statusReason: "the sign-in page asks you to confirm you are not a robot. The page is open in the tool's window" });
    tabs("gone");
    expect(await resume(jev, code)).toBe("gone");
  });

  it("at a sign-in is not one: a closed tab sends that job to the by-hand list as before", async () => {
    seed(entry(1, { waitingFor: "robot_check", statusReason: "the sign-in page asks you to confirm you are not a robot. The page is open in the tool's window" }));
    tabs("gone");
    expect(await resume(jev, code)).toBe("gone");
    expect(loadQueue().entries[0]?.status).toBe("needs_review");
  });
});

describe("a Submit the person clicked in the tool's window", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    tabs("open");
    vi.mocked(hasOpenTab).mockResolvedValue(true);
    vi.mocked(loadSession).mockReturnValue({ [code]: { targetId: "tab", url: url(1), since: new Date().toISOString() } });
  });

  it("is handed to them when the tab shows the code prompt, and Submit is not clicked again", async () => {
    seed(entry(1, { status: "in_progress", waitingFor: null }));
    vi.mocked(codePromptShowing).mockResolvedValue(true);
    expect(await submitAndRecord(jev, code, false, false)).toBe(false);
    expect(submitJob).not.toHaveBeenCalled();
    expect(loadQueue().entries[0]).toMatchObject({ status: "awaiting_user_action", waitingFor: "human_code" });
    expect(mutateSession).toHaveBeenCalled();
    expect(pickJobs(loadQueue().entries, [code], { count: 1, dry: false }).picked).toEqual([]);
  });

  it("is found by the sweep before a later run fills the form again", async () => {
    seed(entry(1, { status: "in_progress", waitingFor: null }));
    vi.mocked(codePromptShowing).mockResolvedValue(true);
    await sweep();
    expect(loadQueue().entries[0]).toMatchObject({ status: "awaiting_user_action", waitingFor: "human_code" });
  });

  it("leaves a form with no prompt to be submitted as usual", async () => {
    seed(entry(1, { status: "in_progress", waitingFor: null }));
    vi.mocked(codePromptShowing).mockResolvedValue(false);
    vi.mocked(submitJob).mockRejectedValue(new Error("not ready to submit: test"));
    expect(await submitAndRecord(jev, code, false, false)).toBe(false);
    expect(submitJob).toHaveBeenCalledTimes(1);
  });

  it("does not read a code box the form had when it was filled as the board's prompt", async () => {
    const submit = await vi.importActual<typeof import("../src/browser/submit.js")>("../src/browser/submit.js");
    const page = { evaluate: vi.fn().mockResolvedValue("Enter the referral code if you have one"), close: vi.fn() };
    vi.mocked(pageFor).mockResolvedValue(page as unknown as Page);
    vi.mocked(loadPlan).mockReturnValue({ dump: { fields: [{ label: "Enter the referral code", hint: "" }] }, plan: { fields: [] } } as unknown as ReturnType<typeof loadPlan>);
    expect(await submit.codePromptShowing(code)).toBe(false);
    vi.mocked(loadPlan).mockReturnValue({ dump: { fields: [{ label: "First name", hint: "" }] }, plan: { fields: [] } } as unknown as ReturnType<typeof loadPlan>);
    page.evaluate.mockResolvedValue("A security code was sent to your email. Enter it below");
    expect(await submit.codePromptShowing(code)).toBe(true);
  });
});

describe("when Submit was clicked, and how an unconfirmed click is settled", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    tabs("open");
    vi.mocked(hasOpenTab).mockResolvedValue(true);
    vi.mocked(codePromptShowing).mockResolvedValue(false);
    vi.mocked(loadSession).mockReturnValue({ [code]: { targetId: "tab", url: url(1), since: new Date().toISOString() } });
  });

  it("is noted at the tool's own click, and kept when the board's check follows", async () => {
    seed(entry(1, { status: "in_progress", waitingFor: null }));
    vi.mocked(submitJob).mockImplementation(async (_jev, _id, opts) => {
      opts?.onClick?.();
      return { state: "application_form", confidence: 1, url: url(1), excerpt: "", errors: [], needsCode: true, humanCheck: false, refused: false, formStillOpen: true } as unknown as Awaited<ReturnType<typeof submitJob>>;
    });
    await submitAndRecord(jev, code, false, false);
    const e = loadQueue().entries[0];
    expect(e).toMatchObject({ status: "awaiting_user_action", waitingFor: "human_code" });
    expect(assist).toHaveBeenCalledWith(expect.objectContaining({ company: "Example" }), "human_code", url(1));
    expect(e?.clickedAt).toBeTruthy();
  });

  it("is noted when the person's own click is handed to them", async () => {
    seed(entry(1, { status: "in_progress", waitingFor: null }));
    vi.mocked(codePromptShowing).mockResolvedValue(true);
    await submitAndRecord(jev, code, false, false);
    expect(loadQueue().entries[0]?.clickedAt).toBeTruthy();
  });

  it("keeps the click time when the tab is lost, and says how to settle it from the employer's email", async () => {
    const clicked = "2026-11-30T15:00:00.000Z";
    seed(entry(1, { clickedAt: clicked }));
    tabs("gone");
    expect(await resume(jev, code)).toBe("unconfirmed");
    const e = loadQueue().entries[0];
    expect(e?.clickedAt).toBe(clicked);
    expect(e?.statusReason).toContain(`npx jev mark ${code} --status applied`);
  });

  it("takes the last change as the click time for a challenge an older run expired", async () => {
    const before = entry(1, { status: "needs_review", waitingFor: null, statusReason: "the board emailed you a code to confirm a person is applying. The filled form is open in the tool's window. It was left open too long and is closed now: apply by hand" });
    seed({ ...before, updatedAt: "2026-11-30T20:00:00.000Z" });
    vi.mocked(loadSession).mockReturnValue({});
    await sweep();
    expect(loadQueue().entries[0]).toMatchObject({ status: "submission_unknown", clickedAt: "2026-11-30T20:00:00.000Z" });
  });

  it("names the way to settle a challenge an older run expired, once the sweep has found it", async () => {
    seed(entry(1, { status: "needs_review", waitingFor: null, statusReason: "the site asks you to confirm you are not a robot. The filled form is open in the tool's window. It was left open too long" }));
    vi.mocked(loadSession).mockReturnValue({});
    await sweep();
    expect(loadQueue().entries[0]?.statusReason).toContain(`npx jev mark ${code} --status applied`);
    expect(pickJobs(loadQueue().entries, [code], { count: 1, dry: false }).refused[0]?.why).toMatch(/Settle it first/);
  });

  it("is cleared when a new attempt at the job starts", () => {
    seed(entry(1, { status: "queued", waitingFor: null, clickedAt: "2026-11-30T15:00:00.000Z" }));
    takeJobs([code], { count: 1, dry: false });
    expect(loadQueue().entries[0]).toMatchObject({ status: "in_progress", clickedAt: null });
  });

  it("survives a new search of the job boards", () => {
    const previous = entry(1, { status: "submission_unknown", clickedAt: "2026-11-30T15:00:00.000Z" });
    expect(entryFor(previous.job as Parameters<typeof entryFor>[0], null, null, previous).clickedAt).toBe("2026-11-30T15:00:00.000Z");
  });
});

describe("the watch after a sending run", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    tabs("open");
    vi.mocked(hasOpenTab).mockResolvedValue(true);
    vi.mocked(loadSession).mockReturnValue({ [code]: { targetId: "tab", url: url(1), since: new Date().toISOString() } });
    vi.mocked(watchForConfirmation).mockResolvedValue("gave_up");
  });

  it("watches without moving focus, and passes on keeping the tab open", async () => {
    seed(entry(1));
    vi.mocked(watchForConfirmation).mockResolvedValue("submitted");
    expect(await watchEmailChallenges(jev, [code], { keepOpen: true })).toEqual([code]);
    expect(vi.mocked(watchForConfirmation).mock.calls[0]?.[2].focus).toBe(false);
    expect(closeJobTab).not.toHaveBeenCalled();
  });

  it("passes a stop to every form it watches", async () => {
    seed(entry(1), entry(2));
    let stop = false;
    await watchEmailChallenges(jev, [code, jobId(url(2))], { stop: () => stop });
    stop = true;
    for (const call of vi.mocked(watchForConfirmation).mock.calls) expect(call[2].stop?.()).toBe(true);
  });
});
