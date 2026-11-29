import { judge } from "./jev";
import { decisionsModel, judgeOpenAI } from "./openai-decisions";
import type { Config, Decision, ImageReview, Observation } from "./domain";
export interface JudgmentEngine {
  id: string;
  model: string;
  keyName: string;
  judge(
    batch: Observation[],
    config: Config,
    key: string,
    signal: AbortSignal,
    reserve: (records: number) => Promise<void>,
  ): Promise<{
    decisions: Decision[];
    durationMs: number;
    imageReviews?: ImageReview[];
    inputTokens?: number;
  }>;
}
export function judgmentEngines(
  jev: typeof judge = judge,
): ReadonlyMap<string, JudgmentEngine> {
  return new Map([
    [
      "jev",
      {
        id: "jev",
        model: "jev-latest",
        keyName: "TypeSafe API Key",
        async judge(batch, config, key, signal, reserve) {
          await reserve(batch.length);
          return jev(batch, config, key, signal);
        },
      },
    ],
    [
      "openai-decisions",
      {
        id: "openai-decisions",
        model: decisionsModel,
        keyName: "OpenAI API Key",
        judge: judgeOpenAI,
      },
    ],
  ]);
}
