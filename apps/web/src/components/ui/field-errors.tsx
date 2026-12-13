import { createContext, type ReactNode, useContext, useMemo } from "react";
import { fieldErrors } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";

const FieldErrorContext = createContext<ReadonlyMap<string, string>>(new Map());
/** Set by a Field showing an error, so the Input inside it is marked aria-invalid and drawn in red. */
export const InvalidContext = createContext(false);

/** Makes the fields a validation error names show it: red border, aria-invalid and a line under them. */
export function FieldErrors({ error, children }: { error: unknown; children: ReactNode }) {
  const t = useT();
  const map = useMemo(() => fieldErrors(t, error), [t, error]);
  return <FieldErrorContext.Provider value={map}>{children}</FieldErrorContext.Provider>;
}

/** The message for the field with this form name, if the current error names it. */
export function useFieldError(name: string | undefined): string | undefined {
  const map = useContext(FieldErrorContext);
  return name === undefined ? undefined : map.get(name);
}
