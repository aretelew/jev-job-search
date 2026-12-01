import { describe, expect, it, vi } from "vitest";
import { assist, notify } from "../src/run/assist.js";
import { notifyDesktop, openExternal } from "../src/util/platform.js";

describe("the test suite", () => {
  it("never shows a notification or opens a page on the person's desktop", () => {
    expect(vi.isMockFunction(notifyDesktop)).toBe(true);
    expect(vi.isMockFunction(openExternal)).toBe(true);
    notify("jev-job-search needs you", "Example: a test");
    assist({ company: "Example", title: "Intern" }, "human_code", "https://boards.greenhouse.io/example/jobs/1");
  });
});
