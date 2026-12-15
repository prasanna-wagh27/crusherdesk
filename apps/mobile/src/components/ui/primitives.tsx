// Adapted from the React Native Reusables NativeWind registry. See LICENSE.
import { cva, type VariantProps } from "class-variance-authority";
import clsx, { type ClassValue } from "clsx";
import type { ComponentProps } from "react";
import { Text as NativeText, Pressable, View } from "react-native";
import { twMerge } from "tailwind-merge";

const cn = (...values: ClassValue[]) => twMerge(clsx(values));

const buttonVariants = cva(
  "min-h-14 items-center justify-center rounded-xl border border-border px-3 active:opacity-80",
  {
    variants: {
      variant: {
        primary: "border-primary bg-primary",
        secondary: "bg-card",
        success: "border-success bg-success",
        danger: "border-destructive bg-destructive",
        warning: "border-warning bg-warning",
      },
    },
    defaultVariants: { variant: "secondary" },
  },
);

export function Button({
  className,
  variant,
  ...props
}: ComponentProps<typeof Pressable> & VariantProps<typeof buttonVariants>) {
  return (
    <Pressable
      accessibilityRole="button"
      className={cn(
        buttonVariants({ variant }),
        props.disabled &&
          (variant && variant !== "secondary" ? "opacity-40" : "border-border bg-background opacity-60"),
        className,
      )}
      {...props}
    />
  );
}

export function Card({ className, ...props }: ComponentProps<typeof View>) {
  return <View className={cn("rounded-2xl border border-border bg-card", className)} {...props} />;
}

export function Text({ className, ...props }: ComponentProps<typeof NativeText>) {
  return <NativeText className={cn("text-base text-foreground", className)} {...props} />;
}
