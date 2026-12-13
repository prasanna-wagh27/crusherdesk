import { translator } from "@crusherdesk/i18n";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TripTick } from "../src/screens/billing/billing.tsx";

it("gives each bill-preview tick a 44px labelled tap target", () => {
  const label = translator("en")("web.billing.includeTrip", { challan: "CKN-0042" });
  const html = renderToStaticMarkup(<TripTick label={label} checked onChange={() => {}} />);
  expect(label).toBe("Include challan CKN-0042 in the bill");
  expect(html).toMatch(/^<label class="[^"]*size-11/);
  expect(html).toContain('aria-label="Include challan CKN-0042 in the bill"');
  expect(html).toContain("size-5");
  expect(html).toContain("checked");
  expect(translator("mr")("web.billing.includeTrip", { challan: "1" })).toContain("चलन 1");
});
