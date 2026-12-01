export type JsonPath = readonly (string | number)[];

export type JsonStringEvent
  = | { readonly type: "string-delta"; readonly path: JsonPath; readonly delta: string }
    | { readonly type: "string-end"; readonly path: JsonPath }
    | { readonly type: "object-end"; readonly path: JsonPath };

type Frame
  = | { kind: "object"; path: JsonPath; key?: string; expectingKey: boolean }
    | { kind: "array"; path: JsonPath; index: number };

/** Extract previews from a single JSON container. Validate the full reply separately. */
export function jsonStringStream(select: (path: JsonPath) => boolean, emit: (event: JsonStringEvent) => void) {
  const stack: Frame[] = [];
  let finished = false;
  let string: { key?: Extract<Frame, { kind: "object" }>; path?: JsonPath; pending: string; escape: string } | undefined;

  function flush(path: JsonPath, pending: string, complete: boolean): string {
    const end = !complete && /[\uD800-\uDBFF]$/.test(pending) ? -1 : pending.length;
    const delta = pending.slice(0, end);
    if (delta) {
      emit({ type: "string-delta", path, delta });
    }
    return pending.slice(end);
  }

  return (chunk: string) => {
    if (finished) {
      return;
    }
    for (const char of chunk) {
      if (string) {
        if (string.escape || char === "\\") {
          string.escape += char;
          if (string.escape.length < 2 || (string.escape[1] === "u" && string.escape.length < 6)) {
            continue;
          }
          if (string.key || string.path) {
            try {
              string.pending += JSON.parse(`"${string.escape}"`);
            } catch {
              finished = true;
              return;
            }
          }
          string.escape = "";
        } else if (char === "\"") {
          if (string.key) {
            string.key.key = string.pending;
            string.key.expectingKey = false;
          } else if (string.path) {
            flush(string.path, string.pending, true);
            emit({ type: "string-end", path: string.path });
          }
          string = undefined;
        } else if (string.key || string.path) {
          string.pending += char;
        }
        continue;
      }

      const parent = stack.at(-1);
      if (char === "{" || char === "[") {
        const segment = parent?.kind === "array" ? parent.index : parent?.key;
        const path = parent && segment !== undefined ? [...parent.path, segment] : [];
        stack.push(char === "{"
          ? { kind: "object", path, expectingKey: true }
          : { kind: "array", path, index: 0 });
      } else if (parent && char === "\"") {
        string = { pending: "", escape: "" };
        if (parent.kind === "object" && parent.expectingKey) {
          string.key = parent;
        } else {
          const segment = parent.kind === "array" ? parent.index : parent.key;
          if (segment !== undefined) {
            const path = [...parent.path, segment];
            if (select(path)) {
              string.path = path;
            }
          }
        }
      } else if (parent && char === ",") {
        if (parent.kind === "array") {
          parent.index++;
        } else {
          parent.key = undefined;
          parent.expectingKey = true;
        }
      } else if (parent && (char === "}" || char === "]")) {
        if (char === "}" && parent.kind === "object") {
          emit({ type: "object-end", path: parent.path });
        }
        stack.pop();
        if (!stack.length) {
          finished = true;
          return;
        }
      }
    }
    if (string?.path) {
      string.pending = flush(string.path, string.pending, false);
    }
  };
}
