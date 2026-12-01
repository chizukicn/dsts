import { describe, expect, it } from "vitest";
import { parseImageDataURL } from "../../src/utils/image";

describe("parseImageDataURL", () => {
  it("parses valid jpeg data urls", () => {
    expect(parseImageDataURL("data:image/jpeg;base64,abcd")).toEqual({
      mediaType: "image/jpeg",
      data: "abcd"
    });
  });

  it("normalizes media type casing", () => {
    expect(parseImageDataURL("data:image/PNG;base64,zzzz")).toEqual({
      mediaType: "image/png",
      data: "zzzz"
    });
  });

  it("rejects non-data urls and invalid payloads", () => {
    expect(parseImageDataURL("https://example.com/a.png")).toBeUndefined();
    expect(parseImageDataURL("data:image/svg+xml;base64,abcd")).toBeUndefined();
    expect(parseImageDataURL("data:image/png;base64,")).toBeUndefined();
    expect(parseImageDataURL("data:image/png;base64,abc")).toBeUndefined();
    expect(parseImageDataURL("data:image/png;base64,ab?d")).toBeUndefined();
  });
});
