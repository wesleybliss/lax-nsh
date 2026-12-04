import { signal } from "nsh";

/** In-place edit state, owned by the list (not the row) so a recycled cell can't inherit it. */
export type MessageEdit = {
  ts: () => string | null;
  text: () => string;
  start: (ts: string, text: string) => void;
  change: (text: string) => void;
  end: () => void;
};

export function createMessageEdit(): MessageEdit {
  const ts = signal<string | null>(null);
  const text = signal("");
  return {
    ts: () => ts(),
    text: () => text(),
    start: (t, initial) => {
      ts.set(t);
      text.set(initial);
    },
    change: (value) => text.set(value),
    end: () => ts.set(null),
  };
}
