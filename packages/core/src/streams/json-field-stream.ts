import type { FieldDelta } from "./field-stream";
import { jsonStringStream } from "./json-string-stream";

export function jsonFieldStream(fields: readonly string[]): (chunk: string) => FieldDelta[] {
  const selected = new Set(fields);
  let events: FieldDelta[] = [];
  const consume = jsonStringStream(
    ([field, ...rest]) => rest.length === 0 && typeof field === "string" && selected.has(field),
    (event) => {
      const [field] = event.path;
      if (event.type === "string-delta" && typeof field === "string") {
        events.push({ type: "field-delta", field, delta: event.delta });
      }
    }
  );
  return (chunk) => {
    events = [];
    consume(chunk);
    return events;
  };
}
