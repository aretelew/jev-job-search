import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { stopOnEnter } from "../src/util/terminal.js";

const input = (isTTY: boolean) => Object.assign(new EventEmitter(), { isTTY, pause: vi.fn() });

describe("Enter as a way to stop waiting", () => {
  it("listens only at a terminal a person types into", () => {
    const scripted = input(false);
    const enter = stopOnEnter(scripted);
    expect(enter.interactive).toBe(false);
    expect(scripted.listenerCount("data")).toBe(0);
    enter.done();
    expect(scripted.pause).not.toHaveBeenCalled();
  });

  it("stops on a press, forgets it on reset, and lets go when done", () => {
    const tty = input(true);
    const enter = stopOnEnter(tty);
    expect(enter.interactive).toBe(true);
    expect(enter.stop()).toBe(false);
    tty.emit("data", "\n");
    expect(enter.stop()).toBe(true);
    enter.reset();
    expect(enter.stop()).toBe(false);
    enter.done();
    expect(tty.listenerCount("data")).toBe(0);
    expect(tty.pause).toHaveBeenCalled();
  });
});
