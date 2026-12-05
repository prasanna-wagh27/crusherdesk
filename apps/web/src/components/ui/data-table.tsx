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

/**
 * Table for desktop, compact list for phones (pass `mobileRow`; without it the table scrolls sideways).
 * Lives inside a Card/Panel: rows run edge to edge, with the demo's pale header and hairline dividers.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  mobileRow,
  loading,
  empty,
}: {
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  mobileRow?: (row: T) => React.ReactNode;
  loading?: boolean;
  empty?: React.ReactNode;
}) {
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
