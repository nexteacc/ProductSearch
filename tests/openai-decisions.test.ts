import assert from "node:assert/strict";
import { test } from "node:test";
import { validateConfig, type Observation } from "../src/domain";
import { judgeOpenAI } from "../src/openai-decisions";

test("a bad URL does not discard the rest of an OpenAI image batch", async () => {
  const config = validateConfig({
    theme: "豹纹手机壳",
    keyword: "leopard case",
    region: "US",
    platforms: ["amazon"],
    targets: { amazon: 4 },
    judgment: { enabled: true, engine: "openai-decisions" },
  });
  const items: Observation[] = ["good", "expired", "refused", "missing"].map(
    (id) => ({
      id,
      platform: "amazon",
      title: id,
      url: null,
      sourceUrl: "https://www.amazon.com/",
      capturedAt: "2026-11-29",
      imageUrl: id === "missing" ? null : `https://example.com/${id}.jpg`,
    }),
  );
  const sent: string[][] = [];
  const reserved: number[] = [];
  const request: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.model, "gpt-6-luna");
    sent.push(payload.questions.map((q: { name: string }) => q.name));
    return sent.length === 1
      ? Response.json(
          { error: { param: "questions[1].instructions[1].image_url" } },
          { status: 400 },
        )
      : Response.json({
          model: "gpt-6-luna",
          answers: [
            { name: "product_2", type: "refusal" },
            { name: "product_0", type: "predicate", probability: 0.9 },
          ],
        });
  };
  const result = await judgeOpenAI(
    items,
    config,
    "test-key",
    new AbortController().signal,
    async (count) => {
      reserved.push(count);
    },
    request,
  );
  assert.deepEqual(reserved, [3, 2]);
  assert.deepEqual(sent, [
    ["product_0", "product_1", "product_2"],
    ["product_0", "product_2"],
  ]);
  assert.deepEqual(
    result.decisions.map(({ id, recommendationScore }) => [
      id,
      recommendationScore,
    ]),
    [["good", 0.9]],
  );
  assert.deepEqual(
    Object.fromEntries(
      result.imageReviews.map(({ id, status }) => [id, status]),
    ),
    {
      good: "url",
      expired: "unreadable",
      refused: "refused",
      missing: "missing",
    },
  );
});
