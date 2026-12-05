import { useFormat } from "@/lib/i18n.tsx";

/**
 * An amount in Indian grouping (₹1,00,000). A `null` is an amount the server did not send, which is what
 * Hide Money logins get, so it renders as a dash and never as ₹0.
 */
export function Money({ paise }: { paise: number | null | undefined }) {
  const f = useFormat();
  if (paise === null || paise === undefined) return <span aria-hidden="true">—</span>;
  return <span className="tnum">{f.paise(paise)}</span>;
}
