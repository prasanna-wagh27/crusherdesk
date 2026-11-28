"use client";
import { Toaster as Sonner } from "sonner";

export function Toaster() {
  return (
    <Sonner
      position="top-center"
      offset={72}
      mobileOffset={{ top: 64 }}
      toastOptions={{
        classNames: {
          toast: "!rounded-xl !border-border !bg-card !text-card-foreground !shadow-md !text-sm",
          description: "!text-muted-foreground",
        },
      }}
    />
  );
}
