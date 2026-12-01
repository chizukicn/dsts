export async function* readSSE(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = body.getReader();
  const cancel = () => {
    void reader.cancel(signal?.reason).catch(() => undefined);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  try {
    signal?.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let offset = 0;
      const lineEnd = done ? /\r\n|[\r\n]/g : /\r\n|\n|\r(?!$)/g;
      for (const match of buffer.matchAll(lineEnd)) {
        const line = buffer.slice(offset, match.index);
        offset = match.index + match[0].length;
        if (!line && data.length) {
          yield data.join("\n");
          data = [];
        } else if (line === "data" || line.startsWith("data:")) {
          data.push(line.slice(5).replace(/^ /, ""));
        }
      }
      buffer = buffer.slice(offset);
      if (done) {
        return;
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
