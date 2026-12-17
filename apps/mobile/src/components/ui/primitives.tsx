// Adapted from the React Native Reusables NativeWind registry. See LICENSE.
import { cva, type VariantProps } from "class-variance-authority";
import clsx, { type ClassValue } from "clsx";
import type { ComponentProps } from "react";
import { Text as NativeText, Pressable, View } from "react-native";
import { twMerge } from "tailwind-merge";

const cn = (...values: ClassValue[]) => twMerge(clsx(values));

const buttonVariants = cva(
  "min-h-14 items-center justify-center rounded-xl border border-input px-3 active:opacity-80",
  {
    variants: {
      variant: {
        primary: "border-primary bg-primary",
        secondary: "bg-card",
        // One action colour: success and warning buttons are orange too; only delete-type actions are red.
        success: "border-primary bg-primary",
        danger: "border-destructive bg-destructive",
        warning: "border-primary bg-primary",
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
        // Explicit grey surface, never faded orange: a disabled CTA must stay readable outdoors.
        props.disabled && "border-disabled bg-disabled",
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
