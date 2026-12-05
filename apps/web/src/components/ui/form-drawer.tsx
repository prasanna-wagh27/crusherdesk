import { XIcon } from "@phosphor-icons/react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import type * as React from "react";
import { useT } from "@/lib/i18n.tsx";
import { cn } from "@/lib/utils.ts";

/**
 * Side drawer on desktop, bottom sheet on a phone. Header and footer stay put while the body scrolls,
 * so the main action is always one tap away (touch targets ≥ 56 px in the footer).
 */
export function FormDrawer({
  open,
  onOpenChange,
  title,
  description,
  footer,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const t = useT();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            "fixed z-50 flex flex-col bg-card shadow-2xl outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=open]:duration-300",
            "inset-x-0 bottom-0 max-h-[94dvh] rounded-t-3xl pb-[env(safe-area-inset-bottom)] data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
            "md:inset-y-0 md:right-0 md:bottom-auto md:left-auto md:max-h-none md:h-full md:w-full md:max-w-[560px] md:rounded-none md:rounded-l-3xl md:pb-0 md:data-[state=closed]:slide-out-to-right md:data-[state=open]:slide-in-from-right",
            className,
          )}
        >
          <div className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-muted md:hidden" />
          <div className="flex items-start gap-3 px-5 pt-4 pb-3 md:pt-6">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="text-xl leading-tight font-bold tracking-[-0.01em]">
                {title}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description
                className={cn("mt-0.5 text-sm text-muted-foreground", !description && "sr-only")}
              >
                {description ?? title}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close className="grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted">
              <XIcon className="size-5" />
              <span className="sr-only">{t("common.close")}</span>
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto border-t px-5 py-4">{children}</div>
          {footer && <div className="flex gap-2 border-t bg-card px-5 py-3">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
