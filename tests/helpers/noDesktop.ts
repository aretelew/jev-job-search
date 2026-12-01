/**
 * No test reaches the person's desktop: a notification or a page opened in their browser is the
 * tool talking to them, and a test that runs a waiting form through `assist` would otherwise show
 * "jev-job-search needs you" and open their mail at a search for a code no board sent.
 * The commands themselves are tested through `notifyCommand` and `openCommand`, which build them.
 */
import { vi } from "vitest";

vi.mock("../../src/util/platform.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/util/platform.js")>()),
  notifyDesktop: vi.fn(),
  openExternal: vi.fn(),
}));
