// Adapted from the React Native Reusables NativeWind registry. See LICENSE.
import { cva, type VariantProps } from "class-variance-authority";
import clsx, { type ClassValue } from "clsx";
import type { ComponentProps } from "react";
import { Text as NativeText, Pressable, StyleSheet, View } from "react-native";
import { twMerge } from "tailwind-merge";

const cn = (...values: ClassValue[]) => twMerge(clsx(values));

const buttonVariants = cva(
  "min-h-14 items-center justify-center rounded-xl border border-input px-3 active:opacity-80",
  {
    variants: {
      variant: {
        // Filled orange with white text uses the darker primary-strong (5:1 contrast) for sunlight.
        primary: "border-primary-strong bg-primary-strong",
        // Borderless grey: secondary buttons sit inside white cards and sheets (no nested borders).
        secondary: "border-transparent bg-muted",
        // One action colour: success and warning buttons are orange too; only delete-type actions are red.
        success: "border-primary-strong bg-primary-strong",
        danger: "border-destructive bg-destructive",
        warning: "border-primary-strong bg-primary-strong",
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
  // Hairline plus light elevation: Android draws `elevation`, not the iOS shadow utilities.
  return (
    <View
      className={cn("rounded-2xl border border-border bg-card", className)}
      {...props}
      style={[raised, props.style]}
    />
  );
}

export function Text({ className, ...props }: ComponentProps<typeof NativeText>) {
  return <NativeText className={cn("text-base text-foreground", className)} {...props} />;
}

/** Light Android elevation for white cards and raised pills; iOS shadow utilities do nothing on Android. */
export const raised = StyleSheet.create({ card: { elevation: 1 } }).card;
