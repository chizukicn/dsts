import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backoffMs,
  isRetryableHttpStatus,
  postJSON,
  postResponse,
  retryAfterMs,
} from "../../src/clients/http";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function jsonResponse(status: number, body: unknown = {}, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("http retry helpers", () => {
  it("classifies transient HTTP statuses", () => {
    expect(isRetryableHttpStatus(408)).toBe(true);
    expect(isRetryableHttpStatus(409)).toBe(true);
    expect(isRetryableHttpStatus(429)).toBe(true);
    expect(isRetryableHttpStatus(500)).toBe(true);
    expect(isRetryableHttpStatus(529)).toBe(true);
    expect(isRetryableHttpStatus(400)).toBe(false);
    expect(isRetryableHttpStatus(401)).toBe(false);
    expect(isRetryableHttpStatus(404)).toBe(false);
  });

  it("reads retry-after headers", () => {
    expect(retryAfterMs(jsonResponse(429, {}, { "retry-after-ms": "250" }))).toBe(250);
    expect(retryAfterMs(jsonResponse(429, {}, { "retry-after": "2" }))).toBe(2000);
    expect(retryAfterMs(jsonResponse(429))).toBeUndefined();
  });

  it("caps exponential backoff", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    expect(backoffMs(0)).toBe(500);
    expect(backoffMs(1)).toBe(1000);
    expect(backoffMs(10)).toBe(8000);
  });
});

describe("postResponse retries", () => {
  it("retries 429 then succeeds", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse(429, {}, { "retry-after-ms": "0" }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));

    const pending = postResponse(fetcher, "https://example.test/v1", {}, { model: "x" }, {
      maxRetries: 2,
    });
    await vi.runAllTimersAsync();
    const response = await pending;
    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not retry 400", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(400, { error: "bad" }));
    await expect(postResponse(fetcher, "https://example.test/v1", {}, {}, { maxRetries: 2 }))
      .rejects
      .toThrow(/HTTP 400/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not retry mapped getError results", async () => {
    const mapped = new Error("unsupported tools");
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(400));
    await expect(postResponse(fetcher, "https://example.test/v1", {}, {}, {
      maxRetries: 2,
      getError: async () => mapped,
    })).rejects.toBe(mapped);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("retries fetch transport failures", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));

    const pending = postJSON(fetcher, "https://example.test/v1", {}, {}, { maxRetries: 1 });
    await vi.runAllTimersAsync();
    await expect(pending).resolves.toEqual({ ok: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("honors x-should-retry: false", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(500, {}, { "x-should-retry": "false" }));
    await expect(postResponse(fetcher, "https://example.test/v1", {}, {}, { maxRetries: 2 }))
      .rejects
      .toThrow(/HTTP 500/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("stops after maxRetries", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(503, {}, { "retry-after-ms": "0" }));
    const pending = postResponse(fetcher, "https://example.test/v1", {}, {}, { maxRetries: 2 });
    const expectation = expect(pending).rejects.toThrow(/HTTP 503/);
    await vi.runAllTimersAsync();
    await expectation;
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("does not retry when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn();
    await expect(postResponse(fetcher, "https://example.test/v1", {}, {}, {
      signal: controller.signal,
      maxRetries: 2,
    })).rejects.toSatisfy((error: unknown) => isAbortError(error));
    expect(fetcher).not.toHaveBeenCalled();
  });
});

function isAbortError(error: unknown): boolean {
  return typeof error === "object"
    && error !== null
    && "name" in error
    && (error as { name: string }).name === "AbortError";
}
