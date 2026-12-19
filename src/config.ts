/**
 * Single source of every tunable: paths, thresholds, weights, limits.
 * Nothing else in the codebase hardcodes a number that changes behaviour.
 */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const PATHS = {
  root: ROOT,
  data: path.join(ROOT, "data"),
  profile: path.join(ROOT, "data", "profile.json"),
  profileExample: path.join(ROOT, "data", "profile.example.json"),
  /** The style guide for written answers. data/voice.local.md, when present, is the candidate's own and wins over the shipped one. */
  voice: existsSync(path.join(ROOT, "data", "voice.local.md")) ? path.join(ROOT, "data", "voice.local.md") : path.join(ROOT, "data", "voice.md"),
  bank: path.join(ROOT, "data", "bank.json"),
  bankExample: path.join(ROOT, "data", "bank.example.json"),
  queue: path.join(ROOT, "data", "queue.json"),
  /** Every job the tool considered, with what happened to it. */
  /** The four records a person reads, in one folder at the top of the project: applications/. */
  applications: path.join(ROOT, "applications", "all.csv"),
  /** Only the applications that were sent, newest first. It sits at the top of the folder so it is easy to find. */
  applied: path.join(ROOT, "applications", "applied.csv"),
  /** Answers the writer has given before, kept so the same question is not paid for twice. */
  memory: path.join(ROOT, "data", "memory.json"),
  cache: path.join(ROOT, "data", "cache"),
  /** What every user's runs have taught the tool about sites. Shipped with the repository. */
  knowledgeShipped: path.join(ROOT, "knowledge", "sites.json"),
  /** What this machine's runs have learned since. Merged with the shipped notes on reading. */
  knowledgeLocal: path.join(ROOT, "data", "knowledge.json"),
  /** Left by earlier versions: sites found behind a sign-in. Read once more and folded into the notes above. */
  walledHosts: path.join(ROOT, "data", "cache", "walled-hosts.json"),
  /** JEV's ratings of postings, kept so an unchanged posting is not rated again. */
  ratings: path.join(ROOT, "data", "cache", "ratings.json"),
  /** Where each list-site short link was found to lead, so it is looked up once. */
  shortLinks: path.join(ROOT, "data", "cache", "shortlinks.json"),
  /** The job board each Y Combinator company was found to use, or that none was found, and when. */
  ycBoards: path.join(ROOT, "data", "cache", "yc-boards.json"),
  /** JEV's field mappings of forms, kept so an unchanged form is not mapped again. */
  plans: path.join(ROOT, "data", "cache", "plans.json"),
  /** Jobs the tool could not finish and left for the person, with the reason and the link. */
  manual: path.join(ROOT, "applications", "manual.csv"),
  /** Applications sent to a company that also wants a take-home assignment: the link and the instructions, for the person to do. */
  takehome: path.join(ROOT, "applications", "takehome.csv"),
  runs: path.join(ROOT, "data", "runs"),
  /** The person's standing instructions for the daily run. Without this file `daily` does nothing. */
  policy: path.join(ROOT, "data", "policy.json"),
  policyExample: path.join(ROOT, "data", "policy.example.json"),
  /** Emails already looked at for replies, and the ones waiting for the person to confirm. */
  inbox: path.join(ROOT, "data", "runs", "inbox.json"),
  /** Boards the daily run leaves alone until a date, because they asked for a human check or refused a burst. */
  boardPauses: path.join(ROOT, "data", "runs", "board-pauses.json"),
  /** Left by the person to ask a daily run that is working to stop after its current application. */
  dailyStop: path.join(ROOT, "data", "runs", "daily.stop"),
  /** What the scheduled run prints. */
  dailyLog: path.join(ROOT, "data", "runs", "daily.log"),
  /** What the run working now is doing, written by that run as it goes, for the dashboard's live panel. */
  live: path.join(ROOT, "data", "runs", "live.json"),
  /** The job-board accounts the person allowed, and the rule for making new ones. No secret is in it. */
  accounts: path.join(ROOT, "data", "accounts.json"),
  accountsExample: path.join(ROOT, "data", "accounts.example.json"),
  /** What the tool remembers about each account between runs: when it last signed in, attempts, a pause after a lockout. */
  accountsState: path.join(ROOT, "data", "runs", "accounts-state.json"),
  /** The Gmail connection: the OAuth client id and the address. The tokens are in the Keychain. */
  gmail: path.join(ROOT, "data", "gmail.json"),
  /** Verification emails already used, so one message never answers two requests. */
  verifications: path.join(ROOT, "data", "runs", "verifications.json"),
  /** Short locks around read-modify-write of the records, and the lock a browser run holds. */
  locks: path.join(ROOT, "data", "runs", "locks"),
  runLock: path.join(ROOT, "data", "runs", "run.lock"),
  jevUsage: path.join(ROOT, "data", "runs", "jev-usage.jsonl"),
  writerUsage: path.join(ROOT, "data", "runs", "writer-usage.jsonl"),
  imports: path.join(ROOT, "data", "imports"),
  /** Tailored resumes and cover letters, one folder per job: documents/tailored/<Company>_<Role>_<job id>/. */
  documents: path.join(ROOT, "documents", "tailored"),
  /** The person's own files, at the top of the project: the resume to send, a transcript, and the tailored pairs under tailored/. */
  documentsDir: path.join(ROOT, "documents"),
  browserScripts: path.join(ROOT, "src", "forms"),
  /** People found on LinkedIn to reach out to about a job, and what the person did. Personal data of others: git-ignored. */
  outreach: path.join(ROOT, "data", "outreach.json"),
  /** JEV's answers about who a person found on LinkedIn is, kept so an unchanged card is not asked about again. */
  outreachKinds: path.join(ROOT, "data", "cache", "outreach-kinds.json"),
  /** Technical facts about each company from its public pages, one file per company, for the writer to draw on. */
  companyNotes: path.join(ROOT, "data", "cache", "companies"),
  /** The same people as a sheet to open, written after every change to the record. Git-ignored with the rest of applications/. */
  people: path.join(ROOT, "applications", "people.csv"),
} as const;

/** Loads KEY=value lines from .env into process.env without overriding existing values. */
export function loadEnv(file = path.join(ROOT, ".env")): void {
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export type JevProvider = "typesafe" | "openrouter";

export const JEV = {
  /**
   * Two ways to reach the same model. TypeSafe sells JEV directly; OpenRouter resells it. Both take
   * the same request ({ model, state, questions }) and answer in the same shape. `jevProvider()`
   * picks one from the keys in .env.
   */
  providers: {
    typesafe: {
      name: "TypeSafe",
      endpoint: "https://api.typesafe.ai/v1/systemone",
      model: "jev-1.13.0",
      keyEnv: "TYPESAFE_API_KEY",
      keysUrl: "https://console.typesafe.ai/keys",
    },
    openrouter: {
      name: "OpenRouter",
      endpoint: "https://openrouter.ai/api/alpha/decisions",
      model: "typesafe/jev-1.13",
      keyEnv: "OPENROUTER_API_KEY",
      keysUrl: "https://openrouter.ai/keys",
    },
  },
  /**
   * The list price per input token, $0.042 per million at both providers; output tokens are free.
   * Used for the spend cap and the usage log when a response carries no cost (TypeSafe's never does).
   */
  inputUsdPerToken: 0.042 / 1_000_000,
  /** Context window per the model page. We keep requests well under it. */
  contextTokens: 32_000,
  /** Approximate budget for the job description inside a rating request (chars, ~4 chars per token). */
  maxDescriptionChars: 14_000,
  /** Approximate budget for a page's text when deciding page state. */
  maxPageTextChars: 8_000,
  timeoutMs: 20_000,
  maxRetries: 3,
  retryBaseMs: 500,
  /** Hard stop for one discover run, in USD. The model page lists $0.042 per million input tokens. */
  runSpendCapUsd: 1.0,
} as const;

export const DISCOVER = {
  /**
   * How sure the rater must be that a posting meets the profile's mandatory search conditions
   * (preferences.searchRequirements). The question counts only a contradiction against a posting,
   * never missing detail. Measured on an audit of 355 skipped jobs: 0.85 kept 0 of 125 wanted
   * jobs, 0.5 keeps 115 and lets 8 unwanted ones through, most of which other rules catch.
   */
  searchMatchConfidence: 0.5,
  /**
   * How sure the rater must be that a posting is a new grad role (or an internship) to skip it for a
   * person whose preferences.levels leave that kind out. The same bar as "requires professional experience".
   */
  levelSkipConfidence: 0.6,
  /** The rater's "is this a software role" confidence below which a job is skipped as not software. */
  softwareRoleMin: 0.5,
  /** Only postings this fresh are considered. */
  maxAgeDays: 14,
  /** Concurrency for description fetches. */
  fetchConcurrency: 8,
  /** Concurrency for JEV rating calls. */
  rateConcurrency: 6,
  /** Fetch timeout for job pages and ATS APIs. */
  fetchTimeoutMs: 15_000,
  /** How many jobs to surface in the queue per run. */
  queueSize: 150,
  /**
   * Minimum composite score to be queued. Hard rules (work authorization,
   * degree, pay, level) are skips, not scores, so this only trims the long
   * tail of weak matches. The queue is ranked, so the best apply first.
   */
  applyThreshold: 0.25,
  /**
   * Careers sites known to need an account or a login before the form, by hostname fragment.
   * Jobs there are skipped before rating. Sites the apply run finds walled are remembered in
   * data/cache/walled-hosts.json and skipped the same way next time.
   */
  accountWalledHosts: ["eightfold.ai", "careers.microsoft.com", "jobs.intuit.com", "jobs.ea.com"],
  /**
   * Hosts of link shorteners some job lists use instead of the posting's own address. Each such link is
   * resolved to where it leads before jobs are compared, so a posting listed twice is one job and its real
   * job board is known.
   */
  shortLinkHosts: ["go.vansh.nyc"],
  /**
   * Eightfold careers sites, which show a posting from the employer's real board and take no application.
   * A link to one is resolved like a short link, to the posting it shows, so it is one job with that posting.
   */
  eightfoldHosts: ["jobs.nvidia.com"],
  /** The pause between two lookups on one shortener. A first search resolves every link once; later ones only new links. */
  shortLinkGapMs: 200,
  /** The most redirects followed for one link, so a shortener that points at another still resolves. */
  shortLinkMaxHops: 3,
  /** Postings read in one request from a SmartRecruiters board. 100 is the most its API gives. */
  smartRecruitersPageSize: 100,
  /** Pages read from one SmartRecruiters board, newest first. A large employer lists thousands; the newest are what is open now. */
  smartRecruitersMaxPages: 5,
  /** Sources that are read from GitHub. Each entry names the raw file and its parser. */
  sources: {
    simplifyInternships:
      "https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json",
    simplifyNewGrad:
      "https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json",
    canadianInternships2027:
      "https://raw.githubusercontent.com/negarprh/Canadian-Tech-Internships-2027/main/README.md",
    vanshSummer2027:
      "https://raw.githubusercontent.com/vanshb03/Summer2027-Internships/dev/README.md",
    canadaSummer2027:
      "https://raw.githubusercontent.com/michelleokolie/canada-tech-internships-summer-2027/main/README.md",
    /** JobsWithPay public API: intern and entry-level tech jobs read from company job boards (no key). */
    jobsWithPay: "https://jobswithpay.com/api/v1/jobs/search",
  },
  /** Pages of 40 jobs read from JobsWithPay in one search. */
  jobsWithPayPages: 15,
  /**
   * Y Combinator companies that are hiring, from ycombinator.com's public pages. A listing names the
   * companies; each company's page gives its website, and the site's own links name its job board.
   * Jobs that live only on Work at a Startup need a YC sign-in and are not read.
   */
  yc: {
    site: "https://www.ycombinator.com",
    /** The listings read. Each shows up to 50 companies hiring engineers, one posting each. */
    listings: [
      "/jobs/role/software-engineer",
      "/jobs/role/software-engineer/san-francisco",
      "/jobs/role/software-engineer/new-york",
      "/jobs/role/software-engineer/los-angeles",
      "/jobs/role/software-engineer/seattle",
      "/jobs/role/software-engineer/boston",
      "/jobs/role/software-engineer/austin",
      "/jobs/role/software-engineer/chicago",
      "/jobs/role/software-engineer/remote",
      "/jobs/role/software-engineer/canada",
      "/jobs/role/software-engineer/toronto",
    ],
    /** An Ashby board's own page, which names the website of the company it belongs to. */
    ashbyBoardPage: "https://jobs.ashbyhq.com/",
    /** Companies looked up at once, and the pause between two requests to one site. */
    concurrency: 4,
    gapMs: 300,
    /** How long a company's board, or that it has none the tool can read, is trusted before it is looked up again. */
    boardTtlMs: 7 * 24 * 60 * 60_000,
    /** A site that links more boards than this is a list of other companies, not one company's careers page. */
    maxBoardsPerSite: 2,
    /** The most companies kept in the board cache. */
    maxCached: 5_000,
  },
} as const;

/**
 * Composite fit score. Every component is 0..1 before weighting.
 * Weights sum to 1; location and recency are multipliers applied after.
 */
export const FIT_WEIGHTS = {
  stackMatch: 0.22,
  experienceMatch: 0.18,
  callbackLikelihood: 0.3,
  levelFit: 0.15,
  termFit: 0.1,
  interviewPractical: 0.05,
} as const;

/** A posting in Canada ranks with one in the United States: neither country is preferred over the other. */
export const LOCATION_MULTIPLIER = {
  vancouver: 0.75,
  canada: 0.75,
  remote: 0.9,
  us: 0.75,
  international: 0.6,
  unclear: 0.7,
} as const;

/** Applied when the posting asks for a graduation date the candidate does not have. They can still apply, so it ranks lower instead of being dropped. */
export const GRADUATION_MISMATCH_MULTIPLIER = 0.6;

/** Recency multiplier: 1.0 for today, decaying linearly to this floor at maxAgeDays. */
export const RECENCY_FLOOR = 0.7;

export const FORM = {
  /** JEV confidence at or above which a mapping is applied without note. */
  autoConfidence: 0.9,
  /** Below this, Claude decides the field by hand. */
  reviewConfidence: 0.5,
  /**
   * Stricter rules for the answers that must be true. A checkbox is ticked at or above `tick` and
   * left at or below `leave`; between the two a person decides. An answer about the right to work
   * whose option is not a plain yes or no needs `authority` confidence. A choice among at most
   * `statementOptions` statements about the person that code cannot check (can you work in the
   * office, yes or no; office, hybrid or remote) is filled at or above `statement`; below it the
   * writer answers from the facts and the standing answers. An option of a question about where
   * the person would work is placed (a city in a country they may work in, somewhere else, not a
   * place) at or above `place`; below it a person decides that option.
   */
  gates: { tick: 0.7, leave: 0.3, authority: 0.85, statement: 0.8, statementOptions: 6, place: 0.7 },
  /** An answer this short (or a plain yes or no) must be what the box shows, not merely inside it: "No" is not "Not applicable". */
  shortAnswerChars: 3,
  /** Selects with more options than this are pre-filtered in code before JEV sees them. */
  maxOptionsForJev: 40,
  /** How many lists under a list a dropdown is followed into: a choice that is a heading opens the choices under it. */
  maxListLevels: 2,
  /** How many items of a list of several (skills) are searched for and picked in a box that takes many. */
  maxListPicks: 8,
  /** A standing answer to "how did you hear about us" this short is a source's name ("LinkedIn"), tried on a list that has no generic choice; a longer one is a rule for the writer. */
  maxSourceWords: 4,
  /** How many opening words a question the person answered must share with a form's question for their answer to be the one used, not a choice made in code. */
  answeredQuestionWords: 5,
  /** Working hours in a year, for turning the person's yearly pay figure into an hourly rate. */
  hoursPerYear: 2080,
  /** How many extra copies of an attached file are taken off a form that kept them from earlier visits. */
  maxExtraCopies: 5,
  /** How many screens of a list that only draws the rows in view are gone through, and how many of its choices are named when none fits. */
  maxListScreens: 25,
  maxListed: 120,
  /** How many times a page that grew while its lists were being read is read again before it is planned. */
  rereads: 3,
  /** How many of a form's boxes may be switched off when it is read back before the page counts as not on screen: this many, or this share of its boxes, whichever is more. */
  maxSwitchedOff: 3,
  switchedOffShare: 0.34,
  /** How many times an option's place is read while waiting for two reads in a row to agree, before the click is given up. */
  steadyReads: 6,
  /** How many times a page is read again after a fill, for questions that only appear once another is answered. */
  followUpRounds: 3,
  /** The most optional fields that may be left blank because they could not be set. More than this means the fill itself went wrong, and the form is held. */
  maxLeftBlank: 2,
  /** Fields per JEV call. Larger forms are split into several calls. */
  fieldsPerCall: 40,
} as const;

/** Answers JEV already gave to an unchanged question are reused. Turning this off only costs money and time. */
export const CACHE = {
  ratings: true,
  plans: true,
  /** The most form mappings kept. Each is a few kilobytes. */
  maxPlans: 400,
  /** Short links remembered with where they lead. A job keeps its identity only while its link is remembered. */
  maxShortLinks: 50_000,
} as const;

/**
 * Where Chrome is usually installed, per system, in the order they are tried. Chromium and, on
 * Windows, Edge speak the same DevTools protocol and are taken when Chrome itself is not there.
 */
export function chromeCandidates(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === "darwin") {
    const app = "Google Chrome.app/Contents/MacOS/Google Chrome";
    return [`/Applications/${app}`, path.join(env.HOME ?? os.homedir(), "Applications", app), "/Applications/Chromium.app/Contents/MacOS/Chromium"];
  }
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return [...roots.map((r) => path.win32.join(r, "Google", "Chrome", "Application", "chrome.exe")), ...roots.map((r) => path.win32.join(r, "Microsoft", "Edge", "Application", "msedge.exe"))];
  }
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];
}

/** The browser the runner drives: CHROME_PATH from .env when set, else the first usual place that holds one, else the first usual place, so a message can name it. */
export function findChrome(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, exists: (file: string) => boolean = existsSync): string {
  const asked = (env.CHROME_PATH ?? "").trim();
  if (asked) return asked;
  const candidates = chromeCandidates(platform, env);
  return candidates.find((c) => exists(c)) ?? (candidates[0] as string);
}

export const BROWSER = {
  /** The Chrome binary the fill runner drives over the DevTools protocol. Looked up when it is needed, so CHROME_PATH in .env counts. */
  get chromePath(): string {
    return findChrome();
  },
  /** How long a call to the browser itself (not a tab) may take before the tool falls back, as when opening a form's own window. */
  browserCallMs: 5_000,
  /** Size of the runner's Chrome window, and of the window each form opens in. */
  windowWidth: 1280,
  windowHeight: 1000,
  /** Local DevTools port of the runner's own Chrome window. */
  port: 9333,
  /** Its profile lives with the other run data, so it is git-ignored and keeps cookies between runs. */
  profileDir: path.join(ROOT, "data", "runs", "chrome-profile"),
  /** Longest wait for a page to load and its form controls to stop changing. */
  settleMs: 15_000,
  /** A form whose labels keep changing is taken as settled once its controls have held still for this many reads. */
  settleCountPolls: 12,
  /** How long a loaded page with no form controls is given before it is read as having no form. */
  emptyPageMs: 6_000,
  /** Longest wait for a dropdown's options to appear after a click or typing. */
  optionsMs: 4_000,
  /** A page that answered with an error is reopened once after this pause. */
  retryAfterMs: 8_000,
  /** The most months a calendar is turned to reach a date. */
  calendarTurns: 48,
  /** Waits before a typed value the page did not keep is put back: once soon, once later. */
  putBackAfterMs: [1_500, 5_000],
  /** Longest wait for a form to finish saving one field to its own server before the next field is set. */
  saveMs: 3_000,
  /** Longest wait for an uploaded resume to reach the form's server. */
  uploadMs: 20_000,
  /** Longest wait for the page to change after Submit is clicked. */
  submitMs: 12_000,
  /** A page that still looks like the form after that, with no error on it, is given this much longer: some boards take their time to confirm. */
  confirmMs: 20_000,
  pollMs: 150,
  /** Most entries taken off one page in sections the profile fills nothing in (`dropEntries`). */
  maxDroppedEntries: 5,
} as const;

/**
 * The writer for what JEV cannot type: open questions, and fields it was unsure of.
 * By default it is Claude Code itself, run headless, so it uses the person's own subscription and
 * no API key. With ANTHROPIC_API_KEY in .env the Claude API is called directly instead. A person
 * who works with another model picks it with WRITER_BACKEND: see `writerBackend` below.
 */
export const WRITER = {
  command: "claude",
  model: "claude-sonnet-5-5",
  effort: "low",
  timeoutMs: 180_000,
  /** Job description characters handed to the writer. The posting is most of what each call costs. */
  maxDescriptionChars: 4_000,
  /** Posting characters per job when writing the two sheet notes, where the opening paragraph is enough. */
  maxNoteChars: 1_500,
  /**
   * Where the headless call runs. Claude Code adds the CLAUDE.md of the folder it starts in to every
   * prompt, and this project's CLAUDE.md is about changing the code, not about writing answers.
   * An empty folder outside the project keeps those 1,300 tokens out of every call.
   */
  cwd: path.join(os.tmpdir(), "jev-job-search-writer"),
  /**
   * The candidate's context is cached by the provider. A run reads it again within seconds, so the
   * five-minute cache is enough, and writing to it costs 1.25 times the input price where the
   * one-hour cache costs 2 times.
   */
  env: { FORCE_PROMPT_CACHING_5M: "1" },
  /** The Claude API, used instead of Claude Code when ANTHROPIC_API_KEY is in .env. */
  apiUrl: "https://api.anthropic.com/v1/messages",
  apiVersion: "2023-06-01",
  maxOutputTokens: 4_096,
  /**
   * Claude API prices per million tokens for the model above, only to report what API calls cost.
   * Check them against https://www.anthropic.com/pricing when the model changes.
   */
  apiPricesPerMillion: { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 },
  /**
   * The Codex CLI, run headless on the person's ChatGPT plan (WRITER_BACKEND=codex). An empty model
   * means the one Codex itself is set to; WRITER_MODEL in .env names another.
   */
  codex: { command: "codex", model: "" },
  /**
   * Any service that speaks OpenAI's chat completions (WRITER_BACKEND=openai): OpenAI, OpenRouter,
   * Gemini's compatible endpoint, or a model on this machine. WRITER_BASE_URL in .env replaces the
   * address, and WRITER_MODEL names the model; there is no default one.
   */
  openai: { baseUrl: "https://api.openai.com/v1" },
} as const;

/**
 * The company research step (src/answers/research.ts): before the writer answers a question about a
 * company, one call with web search looks up a few technical facts about it from public pages. It is
 * told the company and the posting and nothing about the candidate, and its facts are cached per company.
 */
export const RESEARCH = {
  effort: "low",
  /** Facts kept per company, at most, and the longest one kept. A longer one is dropped, not cut. */
  maxFacts: 6,
  maxFactChars: 320,
  /** Posting characters sent along so the search finds the right company when the name is common. */
  maxPostingChars: 1_500,
  /** Searches one Claude API research call may make, and what Anthropic charges for each. */
  maxSearches: 5,
  searchUsd: 0.01,
  /** How long a company's facts are reused, and how long a search that found nothing is believed. */
  keepDays: 30,
  emptyKeepDays: 3,
  /** A text box at least this long is an open question worth researching for, whatever it asks. */
  longTextChars: 200,
  /** A shorter box is researched for only when its question is about them: why them, their product, team or work. */
  asksAboutThem: /\bwhy\b|interest|excite|appeal|attract|drawn|our (product|platform|team|mission|company|work|system)|work on|would you (most )?(like|want)/i,
} as const;

/** Tailored resumes and cover letters, written per job from the profile and rendered to PDF by the runner's Chrome. */
export const DOCUMENTS = {
  /** Writing a resume deserves more thought than finishing a form field. */
  effort: "high",
  /** A second writer pass that reads the first draft as a reviewer and tightens it. Twice the writer calls per job. */
  review: true,
  /** The most skills the tailored resume lists. */
  maxSkills: 14,
  /** Bullets per experience or project entry on the tailored resume, at most. */
  maxBullets: 4,
  /** Pages the resume may run to. A longer one loses its lowest-ranked bullets until it fits. */
  resumePages: 1,
  /** Pages the cover letter may run to. */
  coverPages: 1,
  /** Paper for the PDFs, in inches. US Letter; A4 is 8.27 by 11.69. */
  paper: { width: 8.5, height: 11 },
  /** How long one headless Chrome print may take. */
  printTimeoutMs: 30_000,
  /** Time Chrome is given to load the template's fonts before the resume's lines are counted. */
  measureBudgetMs: 5_000,
  /**
   * With resumeEdits "same_layout": rounds of sending the bullets that take more or fewer lines than the person's own
   * back to the writer. A bullet that still does not fit after them goes back to the person's own words.
   */
  layoutRounds: 2,
  /** The stock templates shipped with the tool, and where a person's own go. */
  templatesShipped: path.join(ROOT, "src", "documents", "templates"),
  templatesLocal: path.join(ROOT, "documents", "templates"),
  /** Which template is in use, kept in data/. */
  activeTemplate: path.join(ROOT, "data", "template.json"),
  /**
   * Phrases that mark a letter as machine-written. A cover letter that uses one is sent back once to
   * be rewritten in the person's own register, and refused if it still does. Matched without case.
   */
  machinePhrases: [
    "i am writing to", "i am applying for", "i am applying to", "i would like to apply", "i am excited", "i'm excited", "i am thrilled", "i'm thrilled", "i am passionate", "passionate about", "i believe i would", "i am confident that", "great fit", "perfect fit", "strong fit",
    "aligns with", "aligned with", "resonates", "resonate with", "leverage", "utilize", "furthermore", "moreover", "additionally", "in conclusion", "in today's", "fast-paced", "cutting-edge", "innovative", "dynamic", "impactful",
    "world-class", "best-in-class", "delve", "tapestry", "journey", "seamless", "robust", "spearheaded", "synergy", "eager to contribute", "contribute to your team", "hone my skills", "hit the ground running", "thrive",
    "unique opportunity", "i look forward to hearing", "thank you for considering", "not only", "testament to", "deeply", "truly", "it is worth noting", "skill set", "wealth of experience",
  ],
  /** The longest a cover letter sentence may run, in words, and the longest letter. People write short. */
  maxSentenceWords: 28,
  maxLetterWords: 260,
  /** Words that may be capitalized in a sentence without being a claim about the candidate. */
  plainWords: ["I", "A", "An", "The", "My", "In", "At", "On", "For", "With", "And", "As", "To", "Of", "This", "That", "It", "We", "You", "Your", "Our", "If", "When", "While", "After", "Before", "Over", "Since", "Through", "Then", "There", "Here", "What", "Which", "Who", "How", "Why", "Yes", "No", "Dear", "Hi", "Hello", "Sincerely", "Best", "Regards", "Thank", "Thanks", "Team", "Hiring", "Manager", "Regarding", "Re"],
} as const;

/** Reading the mailbox for replies to applications (`src/mail/status.ts`). */
export const INBOX = {
  /** How many days back a run looks, and how many emails it reads at most. */
  days: 7,
  maxMessages: 60,
  /** How much of an email JEV is shown, when the rules cannot name it: its subject and Gmail's own preview, cut to these lengths. */
  subjectChars: 160,
  snippetChars: 240,
  /** JEV's answer is taken only at or above this confidence. Under it the email waits for the person. */
  jevConfidence: 0.8,
  /** A company name shorter than this is too common a word to match on. */
  minCompanyChars: 4,
  clockSkewMs: 10 * 60_000,
} as const;

/**
 * The daily run (`src/run/daily.ts`). No rate is known to be safe, so these are set to look like
 * one careful person: few applications, spread over boards and employers, minutes apart, and a
 * full stop at the first signs that a board is asking whether a person is there.
 */
export const DAILY = {
  /** Applications a day when the policy names no number, and the most a policy or a flag may ask for. */
  target: 15,
  maxTarget: 25,
  /** Applications to one job board in a day. */
  perBoard: 8,
  /** Applications to one employer in a day, and forms open or unconfirmed with one employer at once. */
  perEmployerPerDay: 1,
  openPerEmployer: 2,
  /** The pause between two submissions to one board: a random time between these two. */
  gapMs: [3 * 60_000, 6 * 60_000],
  /** Boards that asked for a human check in one run before the whole run stops. */
  challengesStopRun: 2,
  /** Jobs one run opens at most, whatever became of them. */
  maxAttempts: 30,
  /** Longest one run lasts. */
  maxMinutes: 90,
  /** The most JEV may cost in a day before the run stops, when the policy names no number. */
  jevBudgetUsd: 0.5,
  /** The name the scheduled run is registered under with macOS, and the time it runs when none is given. */
  label: "com.jev-job-search.daily",
  /** The same on Linux (a systemd user timer and its service) and on Windows (a task in Task Scheduler). */
  systemdUnit: "jev-job-search-daily",
  windowsTask: "jev-job-search daily",
  at: "09:00",
} as const;

/** Signing in to job boards the person has an account on, and making an account where they allowed it (`src/accounts/`). */
export const ACCOUNTS = {
  /** The name every secret is kept under in the Keychain, the keyring or Credential Manager. */
  keychainService: "jev-job-search",
  /** The one password used for employer accounts, set with `jev accounts password`. */
  passwordItem: "accounts-password",
  /** How long a password the tool makes for a new account is. */
  generatedLength: 24,
  /** How long the window that asks for the password waits for the person, in seconds, and how many times it asks again after a password that misses a rule. */
  askSeconds: 300,
  askRounds: 3,
  /**
   * Sign-in tries per account per day. A wrong password is never retried; this bounds everything else (a sign-in before and after an
   * email verification is two). Workday's sessions end within the hour, so a day of reruns on one form signs in again each time.
   */
  maxLoginAttempts: 10,
  /** How many times the tool asks a board to send its verification email again. */
  maxResends: 1,
  /** Steps one sign-in may take before it is handed to the person. */
  maxSteps: 16,
  /** New employer accounts per day when the person set no number of their own. */
  maxNewAccountsPerDay: 3,
  /** The pause after a click on a sign-in page before the page is read again. */
  stepMs: 2_500,
  /** Reads after a click on Sign In or Create Account, while the page has neither moved nor said anything. */
  settleReads: 6,
  /** Extra time a form on an account board gets, for the sign-in and the verification email, on top of RUN.fillTimeoutMs. */
  signInBudgetMs: 240_000,
  /** Reads of a page the sign-in does not know before it is handed to the person: a page still drawing itself gets this many. */
  unknownReads: 4,
  /** What the boards the tool supports ask of a new account's secret (Workday's rules). Only these rules are ever printed, never the secret. */
  mustHave: { minLength: 8, digit: true, lower: true, upper: true, special: true },
} as const;

/** Reading the person's Gmail, with their consent, for the email a board sends to prove an inbox is theirs (`src/mail/`). */
export const GMAIL = {
  scope: "https://www.googleapis.com/auth/gmail.readonly",
  authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  revokeUrl: "https://oauth2.googleapis.com/revoke",
  apiUrl: "https://gmail.googleapis.com/gmail/v1/users/me",
  clientSecretItem: "gmail-client-secret",
  refreshTokenItem: "gmail-refresh-token",
  /** How long `gmail connect` waits for the person to finish Google's consent page. */
  consentWaitMs: 5 * 60_000,
  /** The waits between looks for a verification email. The total is how long a board gets to send it. */
  pollMs: [5_000, 8_000, 12_000, 15_000, 20_000, 30_000, 30_000],
  /** A verification email older than the request by more than this is not the one asked for. */
  clockSkewMs: 60_000,
  /** A verification request is given up after this long. */
  requestTtlMs: 15 * 60_000,
  /** Messages looked at per poll. More than one fresh match is ambiguous and is refused. */
  maxResults: 5,
  timeoutMs: 20_000,
} as const;

/** Help for the person when a form waits on them (`src/run/assist.ts`). */
export const ASSIST = {
  /** Post a notification on the desktop. */
  notify: true,
  /** For an emailed human-check code, open the person's own mail at a search for it. The tool reads no mail for this. */
  openMail: true,
  mailSearchBase: "https://mail.google.com/mail/u/0/#search/",
} as const;

/** What a child process may inherit from the environment. Keys and passwords are not on the list, so no child ever sees one. */
export const CHILD_ENV = {
  allow: [
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TZ", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME",
    "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "__CF_USER_TEXT_ENCODING", "DISPLAY",
    // A Linux desktop: the session a window, a notification or the keyring is reached through.
    "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "DBUS_SESSION_BUS_ADDRESS",
    // Windows: where the system, the person's folders and programs are. A program does not start without them.
    "SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "USERNAME", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles",
    // Without it Windows PowerShell searches the disk for its modules on every start: 18 seconds in place of a third of one, measured.
    "PSModulePath",
  ],
} as const;

/** The environment for a child process: the allowed names only, plus what the caller adds on purpose. */
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const k of CHILD_ENV.allow) if (process.env[k] !== undefined) out[k] = process.env[k];
  return { ...out, ...extra };
}

/** How files are written and locked (`src/util/store.ts`). */
export const STORE = {
  /** How long a command waits for another command's write to finish. */
  lockWaitMs: 15_000,
  lockPollMs: 25,
  /** How many times replacing a file is tried again on Windows while another process has it open. */
  renameRetries: 40,
  /** A write lock older than this was left by a process that hung. */
  lockStaleMs: 60_000,
  /** A run lock older than this was left behind: no run lasts this long. */
  runStaleMs: 6 * 60 * 60_000,
} as const;

/** The dashboard: a page on your own machine that reads the records and lets you change a status by hand. */
export const REPORT = {
  port: 4545,
  /** How many days the overview's chart of applications covers. */
  chartDays: 14,
  /** The statuses the page lets a person set, in the order they are offered. */
  statuses: ["applied", "needs_review", "queued", "skipped", "blocked", "failed"],
  /** How often the page asks what a run is doing while one works, and while none does. */
  livePollMs: 1_500,
  idlePollMs: 6_000,
  /** How long after a run ends the overview still shows what it did. */
  lastRunHours: 12,
  /** How many of a run's latest steps the live panel keeps. */
  liveEvents: 80,
} as const;

/**
 * Which provider JEV is reached through. JEV_PROVIDER in .env decides when it names one. Otherwise
 * TypeSafe when TYPESAFE_API_KEY is set, else OpenRouter when OPENROUTER_API_KEY is set. Null when
 * neither key is there.
 */
export function jevProvider(): JevProvider | null {
  const asked = (process.env.JEV_PROVIDER ?? "").trim();
  if (asked === "typesafe" || asked === "openrouter") return asked;
  if (asked) throw new Error("Unsupported JEV_PROVIDER in .env. It can be typesafe, openrouter, or empty.");
  if (process.env.TYPESAFE_API_KEY?.trim()) return "typesafe";
  if (process.env.OPENROUTER_API_KEY?.trim()) return "openrouter";
  return null;
}

export type WriterBackend = "claude-code" | "api" | "codex" | "openai";
const WRITER_BACKENDS: readonly WriterBackend[] = ["claude-code", "api", "codex", "openai"];

/**
 * Who writes. Claude Code runs headless on the person's own subscription and is the default. With
 * ANTHROPIC_API_KEY in .env the Claude API is called directly and billed to that key.
 * WRITER_BACKEND in .env picks one on purpose: "claude-code", "api" (the Claude API), "codex" (the
 * Codex CLI on a ChatGPT plan) or "openai" (any service that speaks OpenAI's chat completions).
 * A name that is none of these is a mistake in .env, and is said so instead of guessed around.
 */
export function writerBackend(): WriterBackend {
  const asked = (process.env.WRITER_BACKEND ?? "").trim().toLowerCase();
  if (asked) {
    if ((WRITER_BACKENDS as readonly string[]).includes(asked)) return asked as WriterBackend;
    throw new Error(`WRITER_BACKEND in .env is "${asked}". It can be ${WRITER_BACKENDS.join(", ")}, or empty.`);
  }
  return process.env.ANTHROPIC_API_KEY ? "api" : "claude-code";
}

/** The model the writer runs on: WRITER_MODEL from .env when set, else the backend's own. Empty for Codex means the model Codex is set to. */
export function writerModel(backend: WriterBackend = writerBackend()): string {
  const asked = (process.env.WRITER_MODEL ?? "").trim();
  if (asked) return asked;
  if (backend === "codex") return WRITER.codex.model;
  if (backend === "openai") throw new Error("WRITER_BACKEND=openai needs WRITER_MODEL in .env: the name of the model at that service.");
  return WRITER.model;
}

/** Where WRITER_BACKEND=openai sends its calls, and the key it sends. A model on this machine needs no key. */
export function writerApi(): { baseUrl: string; key: string } {
  return { baseUrl: (process.env.WRITER_BASE_URL ?? "").trim().replace(/\/+$/, "") || WRITER.openai.baseUrl, key: (process.env.WRITER_API_KEY ?? "").trim() };
}

/** What the writer is called in what the tool prints, and whether its calls are billed per token to a key. */
export function writerName(backend: WriterBackend = writerBackend()): { name: string; how: string; billed: boolean } {
  if (backend === "api") return { name: "Claude", how: "the Claude API, billed to your key", billed: true };
  if (backend === "codex") return { name: "Codex", how: "Codex on your ChatGPT plan", billed: false };
  if (backend === "openai") return { name: "The writer", how: `${(process.env.WRITER_MODEL ?? "").trim() || "a model"} at ${writerApi().baseUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, "")}, billed to your key`, billed: true };
  return { name: "Claude", how: "Claude Code on your subscription", billed: false };
}

/** The answer memory: what the writer already answered, reused instead of asked again. */
export const MEMORY = {
  enabled: true,
  /** JEV's confidence that a new question asks for the same thing as a remembered one, at or above which the remembered answer is used. */
  sameQuestionConfidence: 0.9,
  /** Remembered questions shown to JEV per open field, closest wording first. */
  candidates: 5,
  /** Share of the shorter question's words the two must have in common before JEV is asked at all. */
  minWordOverlap: 0.3,
} as const;

/** What `doctor` checks against. */
export const DOCTOR = {
  minNodeMajor: 22,
  /** Most job boards refuse a larger resume. */
  maxResumeBytes: 5_000_000,
  /** A queue older than this is worth refreshing before a run: postings close. */
  staleQueueHours: 24,
} as const;

export const RUN = {
  /** How many queued jobs `discover` lists when it is done. */
  listed: 50,
  /**
   * Forms the runner fills side by side, one tab each. One means one job at a time: open, fill, send,
   * close, next. That is the cleanest to watch and the fastest per form, because no tab waits for the
   * window; the documents for the next job are written while this one is being filled.
   */
  fillConcurrency: 1,
  /** Of those, how many may be on the same site at once, and the pause between opening two forms there. Job boards throttle bursts. */
  perHostConcurrency: 1,
  /** Sites that save every field to their server as it changes, and rate-limit bursts: one form at a time, with a longer pause. */
  gentleHosts: ["ashbyhq.com"],
  gentleGapMs: 3_000,
  /** The pause before a submission to a site that has answered a burst with an emailed code before. */
  submitGapAfterCodeMs: 15_000,
  /** The pause between two submissions to the same site. A burst of applications from one person reads as a robot; one form at a time is most of the pacing already. */
  submitGapMs: 5_000,
  /** Longer pauses for sites that react to bursts. Greenhouse asked for an emailed code on 7 of 13 forms sent within minutes. */
  submitGapByHost: { "greenhouse.io": 90_000 } as Record<string, number>,
  /** The most forms one run takes from the same employer. The rest stay queued for another run. */
  perEmployerPerRun: 3,
  /** The pause between two submissions to the same employer, so several of its roles do not arrive within a minute. */
  employerGapMs: 8 * 60_000,
  /** The most pages of one form the tool will walk. A form that goes on longer is left for the person. */
  maxPages: 8,
  /** How long `resume` watches one waiting form for the person to finish it. */
  resumeWaitMs: 5 * 60_000,
  /** How long `apply` on a job the person named waits at a sign-in for them to sign in, before it leaves the page open and moves on. */
  signInWaitMs: 5 * 60_000,
  /** A form kept open for the person is given up after this long: its session has usually expired by then. */
  waitingExpiryHours: 12,
  /** How many times the list of the window's tabs is read before a tab's fate is called unknown, and the pause between reads. */
  tabListTries: 3,
  tabListGapMs: 500,
  /** How long an abandoned fill is given to stop before its form is tried again. */
  abortGraceMs: 5_000,
  /** How many times a form is opened and filled when values did not land. The second go comes when the other forms are done, with the window to itself. */
  fillAttempts: 2,
  /** How much of a page's own text `inspect --text` prints. */
  inspectChars: 12_000,
  /** How many times the writer is asked about one page: once, then again with what did not land and why, as long as a round changes something. */
  resolveRounds: 3,
  /** How many times a page whose Next did not move the form is put right, or pressed again, before the form is left for the person. */
  nextRetries: 2,
  /** Longest one form may take to open and fill. A page that never settles is recorded as blocked instead of holding up the run. */
  fillTimeoutMs: 180_000,
  /** Forms handed to the writer at once. */
  writerConcurrency: 3,
  hostGapMs: 1_000,
} as const;

/**
 * Outreach (`src/outreach/`): finding people on LinkedIn to reach out to about a job. The tool reads
 * search pages in its own Chrome, where the person signed in, and never clicks or sends anything
 * there. These limits are the tool's own, not LinkedIn's: few pages, a person's pace, and a full
 * stop at the first sign LinkedIn objects. Premium does not change how automation is detected.
 */
export const OUTREACH = {
  origin: "https://www.linkedin.com",
  /** Jobs one run takes, and how recent an application must be to be taken without being named. */
  jobsPerRun: 5,
  appliedWithinDays: 7,
  /**
   * Search pages per job, mostly engineers: software engineers, engineering managers, people from the
   * candidate's school, current interns, and one page of recruiters (LinkedIn's own OR, so one page
   * covers the ways employers name them).
   */
  searches: ["software engineer", "engineering manager", "{school}", "intern", 'recruiter OR recruiting OR "early career" OR "university recruiting" OR talent'],
  /** Pages the tool loads on LinkedIn in one local day, counting company lookups. Raise it slowly, only after clean runs. */
  pagesPerDay: 30,
  /** The pause before each page, picked at random in this range, so the pace is a person's and not a burst. */
  pageGapMs: [20_000, 60_000] as readonly [number, number],
  /** How long one page may take to load and show its results, how often it is read meanwhile, and the least time it is given to finish. */
  pageWaitMs: 20_000,
  pollMs: 750,
  minLoadMs: 2_000,
  /** How often `outreach signin` looks at the tab's address while the person signs in, and for how long. */
  signInPollMs: 2_000,
  signInWaitMs: 5 * 60_000,
  /** People kept per job, and at most per employer over all time, so no one team gets a pile of messages from one candidate. */
  perJob: 8,
  perCompany: 10,
  /** Of the people kept for a job, at most this many recruiters: the rest are the engineers and managers. */
  maxRecruiters: 2,
  recruiterKinds: ["campus_recruiter", "recruiter"] as readonly string[],
  /** JEV's answer about a person counts at or above this confidence. Under it the person is not suggested. */
  jevConfidence: 0.6,
  /** How much the kind of person counts when ranking. A kind with no weight is never suggested. */
  weights: { team_manager: 8, campus_recruiter: 8, team_engineer: 7, recruiter: 5, intern_peer: 4 } as Record<string, number>,
  /** A shared school is a bonus, about one step up the list above; a mutual connection a little less, a second-degree link a little. */
  sharedSchool: 2,
  mutual: 1.5,
  secondDegree: 1,
  /** When a message the person sent goes unanswered for this long, one follow-up is suggested, and only one. */
  followUpDays: 7,
  /** Words on a page that mean LinkedIn wants the run to stop: a security check, or a limit reached. */
  checkWords: /security check|verify (?:that )?you(?:'|’)re (?:a )?human|unusual activity|let(?:'|’)s do a quick|captcha/i,
  limitWords: /reached the (?:monthly |weekly )?(?:commercial use )?limit|commercial use limit|too many (?:searches|requests)|you(?:'|’)ve reached/i,
  /** Paths on LinkedIn that are a sign-in or a check, not a page of results. */
  stopPaths: /^\/(?:login|uas\/login|checkpoint|authwall|signup)/,
} as const;
