import { describe, expect, it } from "vitest";
import { mapConcurrent } from "../../src/utils/concurrent";

describe("mapConcurrent", () => {
  it("preserves order with limited concurrency", async () => {
    const started: number[] = [];
    const results = await mapConcurrent([1, 2, 3, 4], 2, async (value, index) => {
      started.push(index);
      await new Promise((resolve) => setTimeout(resolve, 5 * (4 - index)));
      return value * 10;
    });
    expect(results).toEqual([10, 20, 30, 40]);
    expect(started).toEqual([0, 1, 2, 3]);
  });

  it("rejects invalid concurrency", async () => {
    await expect(mapConcurrent([1], 0, async (value) => value)).rejects.toThrow(/concurrency/);
  });
});
