import type { LM, LMFeature, LMRequest, LMResponse } from "../../src/clients/lm";

export type MockLMTurn
  = | LMResponse
    | ((request: LMRequest) => LMResponse | Promise<LMResponse>);

export interface MockLM extends LM {
  readonly requests: LMRequest[];
}

export function createMockLM(
  queue: readonly MockLMTurn[],
  options?: {
    readonly supports?: readonly LMFeature[];
    readonly modelId?: string;
  },
): MockLM {
  const requests: LMRequest[] = [];
  let index = 0;
  return {
    modelId: options?.modelId ?? "mock/test",
    provider: "mock",
    requests,
    supports: () => options?.supports ?? [],
    async generate(request) {
      requests.push(request);
      const turn = queue[index++];
      if (!turn) {
        throw new Error(`Mock LM received unexpected call #${index}`);
      }
      return typeof turn === "function" ? await turn(request) : turn;
    }
  };
}
