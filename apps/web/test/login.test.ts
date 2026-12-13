import { dictionaries } from "@crusherdesk/i18n";
import { expect, it } from "vitest";

it("labels the password sign-in field for both a mobile number and an email, in every language", () => {
  expect(dictionaries.en["web.login.mobileOrEmail"]).toBe("Mobile number or email");
  expect(dictionaries.mr["web.login.mobileOrEmail"]).toContain("ईमेल");
  expect(dictionaries.hi["web.login.mobileOrEmail"]).toContain("ईमेल");
  for (const lang of ["en", "mr", "hi"] as const)
    expect(dictionaries[lang]["web.login.passwordSubtitle"]).not.toBe(
      dictionaries[lang]["login.passwordSubtitle"],
    );
});
