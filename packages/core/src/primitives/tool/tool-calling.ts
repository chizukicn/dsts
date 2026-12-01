export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export class UnsupportedToolCallingError extends Error {
  constructor() {
    super("The model does not support native tool calling");
    this.name = "UnsupportedToolCallingError";
  }
}

export function isUnsupportedToolRequest(status: unknown, code: unknown, message: unknown): boolean {
  return (status === 400 || status === 422) && (
    code === "tool_use_not_supported" || code === "tools_not_supported"
    || (typeof message === "string"
      && /does not support|doesn't support|do not support|not supported|unsupported/i.test(message)
      && /tool calling|function calling|tool use|parallel_tool_calls|tool_choice|\btools\b/i.test(message))
  );
}

export async function requestWithTools<T>(send: () => T): Promise<Awaited<T>> {
  try {
    return await send();
  } catch (error) {
    if (error instanceof Error
      && isUnsupportedToolRequest("status" in error ? error.status : "statusCode" in error ? error.statusCode : undefined, "code" in error ? error.code : undefined, error.message)) {
      throw new UnsupportedToolCallingError();
    }
    throw error;
  }
}

export function parseToolInput(args: string): object {
  try {
    const parsed: unknown = JSON.parse(args);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // ReAct reports invalid arguments as a tool result. The history still needs object input.
  }
  return {};
}
