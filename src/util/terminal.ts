/**
 * Enter at the terminal as a way to stop waiting. Only a terminal a person types into counts: a run
 * started by the scheduler, by a script or with its input redirected has no Enter to press, so
 * `interactive` is false and nothing listens.
 */
export type KeyInput = { isTTY?: boolean; on(event: "data", listener: () => void): unknown; off(event: "data", listener: () => void): unknown; pause(): unknown };

export type EnterStop = {
  /** True when a person is at the terminal and Enter can be pressed. */
  interactive: boolean;
  /** True once Enter was pressed since the start, or since `reset`. */
  stop: () => boolean;
  /** Forgets a press, for the next thing to wait on. */
  reset: () => void;
  /** Stops listening and lets the process end. */
  done: () => void;
};

export function stopOnEnter(input: KeyInput = process.stdin): EnterStop {
  const interactive = !!input.isTTY;
  let pressed = false;
  const onData = () => {
    pressed = true;
  };
  if (interactive) input.on("data", onData);
  return {
    interactive,
    stop: () => pressed,
    reset: () => {
      pressed = false;
    },
    done: () => {
      if (!interactive) return;
      input.off("data", onData);
      input.pause();
    },
  };
}
