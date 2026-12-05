import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createAiSdkExtractor, createMockExtractor } from "../src/ai/index.ts";

const slip = {
  slip_no: "1042",
  vehicle_reg: "MH12AB1234",
  gross_kg: 31_500,
  tare_kg: 11_500,
  net_kg: 20_000,
  date: "05/12/2026",
  confidence: 0.93,
};
const image = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

describe("createMockExtractor", () => {
  it("returns the scripted answer after the schema check and records each call", async () => {
    const mock = createMockExtractor(() => slip);
    const out = await mock.extract({ kind: "slip", image, mime: "image/jpeg" });
    expect(out).toMatchObject({ kind: "slip", fields: slip, model: "mock-vision" });
    expect(mock.calls).toHaveLength(1);
  });

  it("rejects an answer that does not fit the schema, like the real adapter", async () => {
    const mock = createMockExtractor(() => ({ ...slip, confidence: 7 }));
    await expect(mock.extract({ kind: "slip", image, mime: "image/jpeg" })).rejects.toThrow();
  });

  it("propagates a provider failure", async () => {
    const mock = createMockExtractor(() => {
      throw new Error("provider_down");
    });
    await expect(mock.extract({ kind: "pass", image, mime: "image/png" })).rejects.toThrow("provider_down");
  });
});

describe("createAiSdkExtractor", () => {
  it("calls generateObject with the image and parses the model's JSON", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify(slip) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 100, text: 100, reasoning: 0 },
        },
        warnings: [],
      }),
    });
    const extractor = createAiSdkExtractor({
      model,
      modelName: "test-model",
      pricePerMTokenMicroUsd: { input: 100_000, output: 400_000 },
    });
    const out = await extractor.extract({ kind: "slip", image, mime: "image/jpeg" });
    expect(out.fields).toMatchObject({ gross_kg: 31_500, net_kg: 20_000 });
    expect(out.model).toBe("test-model");
    expect(out.costMicroUsd).toBe(140); // (1000 × 0.1 + 100 × 0.4) micro-USD
    const prompt = JSON.stringify(model.doGenerateCalls[0]!.prompt);
    expect(prompt).toContain("weighbridge");
    expect(prompt).toContain("image/jpeg");
  });
});
