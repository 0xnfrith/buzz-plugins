// A component drawn with as much of React as the tabs use (elements, state and effects), so that a test presses what the owner presses.
import { provideReact } from "../../../src/react";

export type Drawn = { props: Record<string, any>; text: string };

/** The component on a screen. `draw` answers every element as it now stands. */
export function onScreen(component: unknown, props: object) {
  const states = new Map<string, unknown>();
  const effects = new Map<string, { on?: readonly unknown[]; stop?: () => void }>();
  let place = "";
  let slot = 0;
  let after: (() => void)[] = [];
  provideReact({
    createElement: (type: unknown, given: object | null, ...children: unknown[]) => ({ type, props: given ?? {}, children }),
    useState(first: unknown) {
      const key = `${place}#${slot++}`;
      if (!states.has(key)) states.set(key, typeof first === "function" ? first() : first);
      return [states.get(key), (next: unknown) => void states.set(key, typeof next === "function" ? next(states.get(key)) : next)];
    },
    useEffect(run: () => (() => void) | undefined, on?: readonly unknown[]) {
      const key = `${place}#${slot++}`;
      const before = effects.get(key);
      if (before?.on !== undefined && on !== undefined && on.every((value, i) => Object.is(value, before.on?.[i]))) return;
      after.push(() => {
        before?.stop?.();
        effects.set(key, { on, stop: run() });
      });
    },
  } as never);
  const draw = (): Drawn[] => {
    const all: Drawn[] = [];
    const text = (node: any, path: string): string => {
      if (node === null || node === undefined || typeof node === "boolean") return "";
      if (Array.isArray(node)) return node.map((child, i) => text(child, `${path}.${i}`)).join("");
      if (typeof node !== "object") return String(node);
      if (typeof node.type === "function") {
        [place, slot] = [path, 0];
        return text(node.type(node.props), `${path}/`);
      }
      const drawn = { props: node.props, text: "" };
      all.push(drawn);
      return (drawn.text = text(node.children, path));
    };
    text({ type: component, props, children: [] }, "tab");
    for (const run of after.splice(0)) run();
    return all;
  };
  return { draw, close: () => effects.forEach((effect) => effect.stop?.()) };
}
