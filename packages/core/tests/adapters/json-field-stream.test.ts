import { describe, expect, it } from "vitest";
import { jsonFieldStream } from "../../src/streams/json-field-stream";
import { jsonStringStream } from "../../src/streams/json-string-stream";

describe("jsonFieldStream", () => {
  it("emits selected string field deltas across chunks", () => {
    const stream = jsonFieldStream(["answer", "ignored"]);
    expect(stream("{\"ans")).toEqual([]);
    expect(stream("wer\":\"Hel")).toEqual([
      { type: "field-delta", field: "answer", delta: "Hel" }
    ]);
    expect(stream("lo\",\"score\":1}")).toEqual([
      { type: "field-delta", field: "answer", delta: "lo" }
    ]);
  });

  it("decodes escaped characters inside selected fields", () => {
    const stream = jsonFieldStream(["text"]);
    expect(stream("{\"text\":\"a\\nb\\\\c\"}")).toEqual([
      { type: "field-delta", field: "text", delta: "a\nb\\c" }
    ]);
  });

  it("ignores nested objects and unselected fields", () => {
    const stream = jsonFieldStream(["answer"]);
    expect(stream("{\"meta\":{\"note\":\"x\"},\"answer\":\"y\"}")).toEqual([
      { type: "field-delta", field: "answer", delta: "y" }
    ]);
  });
});

describe("jsonStringStream", () => {
  it("matches JSON.parse across every two-chunk split and one code unit per chunk", () => {
    const json = "{\"a\\u0062\":[0, {\"text\":\"a\\\"b\\\\c\\n\\ud83d\\ude00😃\"}, [null,\"漢\"], \"\"],\"tail\":\"done\"}";
    const value = JSON.parse(json);
    const expected = [
      [["ab", 1, "text"], value.ab[1].text],
      [["ab", 2, 1], value.ab[2][1]],
      [["ab", 3], value.ab[3]],
      [["tail"], value.tail]
    ];
    function collect(chunks: readonly string[]) {
      const entries: unknown[] = [];
      let text = "";
      const write = jsonStringStream(() => true, (event) => {
        if (event.type === "string-delta") {
          expect(event.delta).not.toMatch(/[\uD800-\uDBFF]$/);
          text += event.delta;
        } else if (event.type === "string-end") {
          entries.push([event.path, text]);
          text = "";
        }
      });
      for (const chunk of chunks) {
        write(chunk);
      }
      return entries;
    }
    for (let index = 0; index <= json.length; index++) {
      expect(collect([json.slice(0, index), json.slice(index)])).toEqual(expected);
    }
    expect(collect(json.split(""))).toEqual(expected);
  });

  it("exposes the received prefix without closing a truncated string", () => {
    const events: unknown[] = [];
    const write = jsonStringStream(() => true, (event) => events.push(event));
    write("{\"answer\":\"yes\\u00");
    expect(events).toEqual([{ type: "string-delta", path: ["answer"], delta: "yes" }]);
  });
});
