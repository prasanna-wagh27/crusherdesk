import { ApiError } from "@crusherdesk/api-client";
import { translator } from "@crusherdesk/i18n";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Field, FieldErrors, Input } from "../src/components/ui/index.ts";
import { errorText, fieldErrors } from "../src/lib/errors.ts";
import { LangProvider } from "../src/lib/i18n.tsx";
import { memberPasswordProblem } from "../src/screens/admin/settings.tsx";
import { invalidInput, Select } from "../src/screens/operations.tsx";
import { TextField } from "../src/screens/records.tsx";
import { tripEditBody } from "../src/screens/trips/trip-edit.ts";

const en = translator("en");
const caught = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a refusal");
};

it("gives each named field its own reason, and the form one sentence", () => {
  const error = invalidInput({ password: "password_short", phone: "phone_invalid", name: "" });
  expect(error.details).toMatchObject({ fields: ["password", "phone", "name"] });
  const fields = fieldErrors(en, error);
  expect(fields.get("password")).toBe("Password must be at least 8 characters.");
  expect(fields.get("phone")).toBe("Enter a 10-digit mobile number.");
  expect(fields.get("name")).toBe("Check this value.");
  expect(fields.has("note")).toBe(false);
  // Two different reasons: the form-level line points at the highlighted fields.
  expect(errorText(en, error)).toBe("Check the highlighted fields.");
  // One reason: the form-level line is that reason.
  expect(errorText(en, invalidInput({ password: "operator_pin" }))).toBe(
    "Use a 6-digit PIN or a password of at least 8 characters.",
  );
});

it("never claims fields are highlighted when none are named", () => {
  expect(errorText(en, invalidInput())).toBe(en("web.error.validationGeneral"));
  expect(fieldErrors(en, invalidInput()).size).toBe(0);
  expect(fieldErrors(en, new Error("x")).size).toBe(0);
  expect(fieldErrors(en, undefined).size).toBe(0);
});

it("maps the server's body/ and payload/ field names to form names", () => {
  const server = new ApiError(
    422,
    "validation",
    "errors.validation",
    { fields: ["body/difference_reason"], keys: ["reason_required"] },
    "",
    null,
  );
  expect([...fieldErrors(en, server)]).toEqual([["difference_reason", "Write a reason."]]);
  expect(errorText(translator("mr"), server)).toBe("कारण लिहा.");
});

it("names the trip edit fields that are wrong, with tare above gross explained", () => {
  const trip = {
    id: "t",
    version: 1,
    grossKg: 30_000,
    discountPaise: 0,
    items: [{ id: "item-1", qtyMilli: 1000, ratePaise: 100 }],
  } as unknown as Parameters<typeof tripEditBody>[0];
  const picks = {
    partyId: "p",
    siteId: null,
    lines: [{ key: "item-1", id: "item-1", materialId: "m" }],
    payMode: "credit" as const,
    reasonCode: "wrong_quantity",
  };
  const form = (values: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries(values)) data.set(k, v);
    return data;
  };
  const ok = { gross: "30000", tare: "10000", "qty-item-1": "1", "rate-item-1": "1", discount: "0" };
  const over = caught(() => tripEditBody(trip, form({ ...ok, tare: "40000" }), picks, true));
  expect([...fieldErrors(en, over)]).toEqual([["tare", "Empty weight must be less than the loaded weight."]]);
  const several = caught(() =>
    tripEditBody(trip, form({ ...ok, "qty-item-1": "", discount: "x" }), picks, true),
  );
  expect([...fieldErrors(en, several).keys()]).toEqual(["qty-item-1", "discount"]);
});

it("accepts an operator PIN of 6 digits or a password of 8+, nothing shorter", () => {
  expect(memberPasswordProblem("12345678", "accountant")).toBeUndefined();
  expect(memberPasswordProblem("123456", "operator")).toBeUndefined();
  expect(memberPasswordProblem("123456", "accountant")).toEqual({ password: "password_short" });
  expect(memberPasswordProblem("12345", "operator")).toEqual({ password: "operator_pin" });
  expect(memberPasswordProblem("12345a", "operator")).toEqual({ password: "operator_pin" });
  expect(memberPasswordProblem("", "partner")).toEqual({ password: "password_short" });
});

it("highlights only the named fields, with aria-invalid and the reason under them", () => {
  const html = renderToStaticMarkup(
    <LangProvider>
      <FieldErrors error={invalidInput({ amount: "amount_required", method: "required" })}>
        <TextField name="amount" label="Amount" />
        <TextField name="note" label="Note" />
        <Field label="Free" name="free">
          <Input />
        </Field>
        <Select
          label="Method"
          name="method"
          value=""
          options={[{ id: "cash", label: "Cash" }]}
          onChange={() => {}}
        />
      </FieldErrors>
    </LangProvider>,
  );
  expect(html.match(/aria-invalid="true"/g)).toHaveLength(2);
  expect(html).toMatch(/name="amount" aria-invalid="true"|aria-invalid="true"[^>]*name="amount"/);
  expect(html).not.toMatch(/name="note"[^>]*aria-invalid/);
  expect(html).toContain("Enter an amount above 0");
  expect(html).toContain("This is required.");
  expect(html.match(/role="alert"/g)).toHaveLength(2);
});

it("leaves every field plain when there is no error", () => {
  const html = renderToStaticMarkup(
    <LangProvider>
      <FieldErrors error={undefined}>
        <TextField name="amount" label="Amount" />
      </FieldErrors>
      <TextField name="outside" label="Outside" error="Own message" />
    </LangProvider>,
  );
  expect(html.match(/aria-invalid="true"/g)).toHaveLength(1);
  expect(html).toContain("Own message");
});
