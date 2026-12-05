import { OCR_SCHEMAS, type OcrKind, type PassFields, type SlipFields } from "@crusherdesk/shared";
import { generateObject, type LanguageModel } from "ai";

/**
 * Vision extraction for weighbridge slips and DigiTP passes (docs/spec/ux-print.md §17). The
 * worker depends on this interface only: production uses the Vercel AI SDK, tests use the mock.
 * Only the slip or pass image is sent to the provider, never names, amounts or account data.
 */
export interface OcrInput {
  kind: OcrKind;
  image: Uint8Array;
  mime: string;
}

export type OcrExtraction =
  | { kind: "slip"; fields: SlipFields; model: string; costMicroUsd: number | null }
  | { kind: "pass"; fields: PassFields; model: string; costMicroUsd: number | null };

export interface OcrExtractor {
  extract(input: OcrInput): Promise<OcrExtraction>;
}

const PROMPTS: Record<OcrKind, string> = {
  slip:
    "This is a photo of a weighbridge (dharam kanta) slip from a stone crusher. Read it and return " +
    "slip_no, vehicle_reg, gross_kg, tare_kg, net_kg (whole kilograms, no separators), date as printed, " +
    "and your own confidence from 0 to 1. Use null for anything you cannot read. Never guess a number.",
  pass:
    "This is a photo or screenshot of a mining transit pass (DigiTP). Return pass_no, pass_type, " +
    "vehicle_reg, brass (quantity in brass, decimals allowed), issued_at as printed, and your own " +
    "confidence from 0 to 1. Use null for anything you cannot read. Never guess a number.",
};

export interface AiSdkExtractorOptions {
  model: LanguageModel;
  /** Recorded with the result (cost and quality are tracked per model). */
  modelName: string;
  /** Price per million tokens in micro-USD; unset = cost unknown (null). */
  pricePerMTokenMicroUsd?: { input: number; output: number };
}

/** The real adapter: AI SDK `generateObject` with the Zod schema of the kind. */
export function createAiSdkExtractor(opts: AiSdkExtractorOptions): OcrExtractor {
  return {
    async extract({ kind, image, mime }) {
      const { object, usage } = await generateObject({
        model: opts.model,
        schema: OCR_SCHEMAS[kind],
        temperature: 0,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: PROMPTS[kind] },
              { type: "file", data: image, mediaType: mime },
            ],
          },
        ],
      });
      const price = opts.pricePerMTokenMicroUsd;
      const costMicroUsd = price
        ? Math.round(
            ((usage.inputTokens ?? 0) * price.input + (usage.outputTokens ?? 0) * price.output) / 1_000_000,
          )
        : null;
      return { kind, fields: object, model: opts.modelName, costMicroUsd } as OcrExtraction;
    },
  };
}

export interface MockExtractor extends OcrExtractor {
  calls: OcrInput[];
}

/**
 * Test adapter: `script` returns the raw model answer for each call (or throws to simulate a
 * provider failure). The answer still goes through the same Zod schema as the real adapter.
 */
export function createMockExtractor(
  script: (input: OcrInput) => unknown | Promise<unknown>,
  modelName = "mock-vision",
): MockExtractor {
  const calls: OcrInput[] = [];
  return {
    calls,
    async extract(input) {
      calls.push(input);
      const raw = await script(input);
      const fields = OCR_SCHEMAS[input.kind].parse(raw);
      return { kind: input.kind, fields, model: modelName, costMicroUsd: 0 } as OcrExtraction;
    },
  };
}
