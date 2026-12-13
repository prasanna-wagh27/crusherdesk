import type * as React from "react";
import { cn } from "@/lib/utils.ts";
import { EmptyState } from "./empty-state.tsx";
import { Skeleton } from "./skeleton.tsx";

export interface Column<T> {
  key: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  align?: "left" | "right";
  className?: string;
}

const blank = (node: React.ReactNode) => node === null || node === undefined || node === false || node === "";

/**
 * A phone layout built from the table's own columns: the first column as the title, the others as
 * label and value lines, and the `actions` (or `action`) column last at full width so its buttons
 * stay on screen.
 */
export function stackedRow<T>(
  columns: readonly Column<T>[],
  actionKeys: readonly string[] = ["actions", "action"],
) {
  return (row: T) => {
    const [title, ...rest] = columns;
    const actions = rest.find((c) => actionKeys.includes(c.key));
    const lines = rest.filter((c) => c !== actions);
    const buttons = actions?.cell(row);
    return (
      <div className="grid gap-1.5 px-4 py-3">
        {title && <div className="min-w-0 font-semibold break-words">{title.cell(row)}</div>}
        {lines.length > 0 && (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            {lines.map((c) => {
              const value = c.cell(row);
              if (blank(value)) return null;
              return blank(c.header) ? (
                <dd key={c.key} className="col-span-2">
                  {value}
                </dd>
              ) : (
                <div key={c.key} className="contents">
                  <dt className="text-muted-foreground">{c.header}</dt>
                  <dd className={cn("min-w-0 break-words", c.align === "right" && "tnum")}>{value}</dd>
                </div>
              );
            })}
          </dl>
        )}
        {!blank(buttons) && <div className="flex flex-wrap gap-2 pt-1 [&_button]:min-h-10">{buttons}</div>}
      </div>
    );
  };
}

/**
 * Table for desktop, compact list for phones (pass `mobileRow`, or `stacked` for a layout made from
 * the columns; without either the table scrolls sideways).
 * Lives inside a Card/Panel: rows run edge to edge, with the demo's pale header and hairline dividers.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  mobileRow: custom,
  stacked,
  loading,
  empty,
}: {
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  mobileRow?: (row: T) => React.ReactNode;
  stacked?: boolean;
  loading?: boolean;
  empty?: React.ReactNode;
}) {
  const mobileRow = custom ?? (stacked ? stackedRow(columns) : undefined);
  if (loading) {
    return (
      <div className="divide-y" aria-busy="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="px-5 py-4">
            <Skeleton className="h-5 w-2/3" />
          </div>
        ))}
      </div>
    );
  }
  if (rows.length === 0) return <>{empty ?? <EmptyState title="—" />}</>;
  return (
    <>
      {mobileRow && (
        <ul className="divide-y md:hidden">
          {rows.map((row) => (
            <li key={rowKey(row)}>{mobileRow(row)}</li>
          ))}
        </ul>
      )}
      <div className={cn("overflow-x-auto", mobileRow && "hidden md:block")}>
        <table className="w-full text-[15px]">
          <thead>
            <tr className="border-b bg-[#fbfbfb] text-left text-sm text-muted-foreground">
              {columns.map((c, i) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(
                    "py-3 pr-3 font-semibold whitespace-nowrap",
                    i === 0 && "pl-5",
                    i === columns.length - 1 && "pr-5",
                    c.align === "right" && "text-right",
                  )}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row) => (
              <tr key={rowKey(row)} className="hover:bg-surface">
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    className={cn(
                      "py-3 pr-3 align-middle",
                      i === 0 && "pl-5",
                      i === columns.length - 1 && "pr-5",
                      c.align === "right" && "tnum text-right",
                      c.className,
                    )}
                  >
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
