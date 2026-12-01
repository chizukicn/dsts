export interface PostOptions {
  readonly signal?: AbortSignal;
  readonly getError?: (response: Response) => Promise<Error | undefined>;
  /**
   * Extra attempts after the first request on transient failures.
   * Default `0` (no retry). OpenAI/Anthropic SDKs use `2`.
   */
  readonly maxRetries?: number;
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object"
    && error !== null
    && "name" in error
    && (error as { name: string }).name === "AbortError";
}

/** Status codes the OpenAI/Anthropic SDKs treat as transient. */
export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

export function retryAfterMs(response: Response): number | undefined {
  const msHeader = response.headers.get("retry-after-ms");
  if (msHeader !== null) {
    const ms = Number(msHeader);
    if (Number.isFinite(ms) && ms >= 0) {
      return ms;
    }
  }
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter === null) {
    return undefined;
  }
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }
  const date = Date.parse(retryAfter);
  if (!Number.isNaN(date)) {
    return Math.max(0, date - Date.now());
  }
  return undefined;
}

/** Exponential backoff with light jitter; capped at 8s (OpenAI-style). */
export function backoffMs(attempt: number): number {
  const base = Math.min(500 * (2 ** attempt), 8000);
  return base + Math.random() * base * 0.25;
}

function shouldRetryHeader(response: Response): boolean | undefined {
  const header = response.headers.get("x-should-retry");
  if (header === "true") {
    return true;
  }
  if (header === "false") {
    return false;
  }
  return undefined;
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    signal?.throwIfAborted();
    return;
  }
  signal?.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      reject(signal?.reason instanceof Error
        ? signal.reason
        : new DOMException("This operation was aborted", "AbortError"));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function postResponse(
  fetcher: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: object,
  options: PostOptions = {},
): Promise<Response> {
  const { signal, getError, maxRetries = 0 } = options;
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) {
    throw new RangeError(`maxRetries must be a nonnegative integer, got ${maxRetries}`);
  }

  const payload = JSON.stringify(body);
  let attempt = 0;
  for (;;) {
    signal?.throwIfAborted();
    let response: Response;
    try {
      response = await fetcher(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: payload,
        signal,
        redirect: "error",
      });
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) {
        throw error;
      }
      if (attempt < maxRetries) {
        const delay = backoffMs(attempt);
        attempt += 1;
        await sleep(delay, signal);
        continue;
      }
      throw error;
    }

    if (response.ok) {
      return response;
    }

    const mapped = await getError?.(response);
    const retryHeader = shouldRetryHeader(response);
    const retryable = mapped === undefined
      && (retryHeader ?? isRetryableHttpStatus(response.status));
    if (!response.bodyUsed) {
      await response.body?.cancel();
    }
    if (mapped) {
      throw mapped;
    }
    if (retryable && attempt < maxRetries) {
      const delay = retryAfterMs(response) ?? backoffMs(attempt);
      attempt += 1;
      await sleep(delay, signal);
      continue;
    }
    throw new Error(`Model request failed with HTTP ${response.status}`);
  }
}

export function endpoint(baseURL: string, path: string): string {
  const url = new URL(baseURL);
  if (!["https:", "http:"].includes(url.protocol) || url.search || url.hash) {
    throw new TypeError("baseURL must be an HTTP(S) URL without a query or fragment");
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${path}`;
  return url.href;
}

export async function postJSON(
  fetcher: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: object,
  options?: PostOptions,
): Promise<unknown> {
  const response = await postResponse(fetcher, url, headers, body, options);
  return response.json();
}
