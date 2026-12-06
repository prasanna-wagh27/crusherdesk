import { z } from "zod";

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[A-Z0-9]$/;
const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function validGstin(gstin: string) {
  if (!GSTIN.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = digits.indexOf(gstin[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return gstin[14] === digits[(36 - (sum % 36)) % 36];
}

export const supplierFields = {
  address: z.string().trim().min(1).max(300).nullish(),
  gstin: z.string().trim().toUpperCase().refine(validGstin, "bad_gstin").nullish(),
};
