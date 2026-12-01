import { jsonStringStream } from "../streams/json-string-stream";

export interface ToolInputObserver {
  start: (field: string, index: number, name: string) => void;
  delta: (field: string, index: number, delta: string) => void;
  complete: (field: string, index: number, name: string, args: string) => void;
}

interface ToolInputParts {
  name: string;
  args: string;
  named: boolean;
  argsEnded: boolean;
}

export function jsonToolInputStream(fields: readonly string[], observer: ToolInputObserver) {
  const selected = new Set(fields);
  const active = new Map<string, Map<number, ToolInputParts>>();
  return jsonStringStream(
    (path) => {
      const [field, index, key] = path;
      return path.length === 3 && typeof field === "string" && selected.has(field)
        && typeof index === "number" && (key === "name" || key === "args");
    },
    (event) => {
      const [field, index, key] = event.path;
      if (typeof field !== "string" || typeof index !== "number" || !selected.has(field)) {
        return;
      }
      const calls = active.get(field) ?? new Map<number, ToolInputParts>();
      const call = calls.get(index);
      if (event.type === "object-end") {
        if (event.path.length === 2 && call) {
          calls.delete(index);
          if (call.named && call.argsEnded) {
            observer.complete(field, index, call.name, call.args);
          }
        }
        return;
      }
      const parts = call ?? { name: "", args: "", named: false, argsEnded: false };
      calls.set(index, parts);
      active.set(field, calls);
      if (key === "name" && !parts.named) {
        if (event.type === "string-delta") {
          parts.name += event.delta;
        } else if (parts.name) {
          parts.named = true;
          observer.start(field, index, parts.name);
          if (parts.args) {
            observer.delta(field, index, parts.args);
          }
        }
      } else if (key === "args" && !parts.argsEnded) {
        if (event.type === "string-delta") {
          parts.args += event.delta;
          if (parts.named) {
            observer.delta(field, index, event.delta);
          }
        } else {
          parts.argsEnded = true;
        }
      }
    }
  );
}
