// Adapted from the React Native Reusables NativeWind registry. See LICENSE.
import { cva, type VariantProps } from "class-variance-authority";
import clsx, { type ClassValue } from "clsx";
import { type ComponentProps, useState } from "react";
import {
  type GestureResponderEvent,
  Text as NativeText,
  Pressable,
  type StyleProp,
  View,
  type ViewStyle,
} from "react-native";
import Animated, { cubicBezier, useReducedMotion } from "react-native-reanimated";
import { twMerge } from "tailwind-merge";

const cn = (...values: ClassValue[]) => twMerge(clsx(values));

/**
 * Shadows. React Native draws `boxShadow` on Android (New Architecture) as well as on web, so white
 * surfaces lift off the zinc canvas instead of sitting grey-on-grey. Orange controls get an orange glow.
 */
export const shadow = {
  /** Cards, chips, secondary buttons: a tight contact shadow plus a wide soft one. */
  card: { boxShadow: "0px 1px 2px rgba(9, 9, 11, 0.04), 0px 4px 12px rgba(9, 9, 11, 0.03)" },
  /** Text fields and dropdowns at rest: a faint inner shadow along the top edge. */
  field: { boxShadow: "inset 0px 1px 2px rgba(9, 9, 11, 0.04)" },
  /** The active segment of a segmented control. */
  segment: { boxShadow: "0px 1px 2px rgba(17, 24, 39, 0.08), 0px 0px 0px 1px rgba(17, 24, 39, 0.06)" },
  /** Bottom bar: a soft shadow cast upwards instead of a top line. */
  bar: { boxShadow: "0px -2px 12px rgba(9, 9, 11, 0.04)" },
  /** Primary buttons. */
  primary: { boxShadow: "0px 2px 10px rgba(247, 106, 21, 0.28)" },
  /** FAB and the New trip button. */
  fab: { boxShadow: "0px 6px 16px rgba(247, 106, 21, 0.34)" },
  /** Dialogs, menus, toasts. */
  overlay: { boxShadow: "0px 12px 32px rgba(9, 9, 11, 0.16)" },
} as const;

// 1dp border, not the hairline: on a 3x screen a hairline outline was invisible on white.
const buttonVariants = cva("min-h-[50px] items-center justify-center rounded-xl border-[1px] px-4", {
  variants: {
    variant: {
      // One action colour: success and warning buttons are orange too; only delete-type actions are red.
      primary: "border-primary bg-primary",
      // Outline / utility: white with a #D0D5DD line, clearly tappable, never confused with disabled.
      secondary: "border-input bg-card",
      /** Second action next to a primary one: soft orange tint, thin orange border, orange text. */
      soft: "border-primary-border bg-primary-soft",
      success: "border-primary bg-primary",
      danger: "border-destructive bg-destructive",
      warning: "border-primary bg-primary",
      /** A picked choice tile: near-black, so a screen isn't covered in orange. */
      inverse: "border-inverse bg-inverse",
      /** Text-only action: orange text, a soft orange tint while pressed. */
      ghost: "border-transparent bg-transparent",
    },
  },
  defaultVariants: { variant: "secondary" },
});
const pressedClass = {
  primary: "border-primary-pressed bg-primary-pressed",
  secondary: "bg-muted",
  soft: "border-primary/60 bg-primary-soft",
  success: "border-primary-pressed bg-primary-pressed",
  danger: "opacity-90",
  warning: "border-primary-pressed bg-primary-pressed",
  inverse: "opacity-90",
  ghost: "bg-primary-soft",
} as const;
const shadowFor = (variant: keyof typeof pressedClass) =>
  variant === "secondary" || variant === "inverse"
    ? shadow.card
    : variant === "danger" || variant === "ghost" || variant === "soft"
      ? undefined
      : shadow.primary;

/** iOS-style continuous corners on anything rounded (ignored where unsupported). */
export const smooth = { borderCurve: "continuous" } as const;

/** Strong ease-out for UI that enters or responds: fast start, soft landing. Never ease-in. */
export const EASE_OUT = cubicBezier(0.23, 1, 0.32, 1);

/**
 * Press feedback: the control shrinks to 97% while the finger is down, in 120 ms, and the label and
 * icon shrink with it. Starts on press-in so the tap feels instant. Off under Reduce motion.
 */
export function usePressScale(disabled?: boolean | null) {
  const [down, setDown] = useState(false);
  const reduced = useReducedMotion();
  return {
    down,
    pressStyle: {
      transform: [{ scale: down && !disabled && !reduced ? 0.97 : 1 }],
      transitionProperty: "transform",
      transitionDuration: 120,
      transitionTimingFunction: EASE_OUT,
    } as const,
    pressIn: () => setDown(true),
    pressOut: () => setDown(false),
  };
}
export const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function Button({
  className,
  variant,
  style,
  busy,
  onPressIn,
  onPressOut,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "style"> &
  VariantProps<typeof buttonVariants> & {
    style?: StyleProp<ViewStyle>;
    /** Working on it: keeps its colour (at 90%) and ignores taps; never turns grey like disabled. */
    busy?: boolean;
  }) {
  const kind = variant ?? "secondary";
  const off = props.disabled && !busy;
  const { down, pressStyle, pressIn, pressOut } = usePressScale(props.disabled || busy);
  return (
    <AnimatedPressable
      hitSlop={2}
      accessibilityRole="button"
      className={cn(
        buttonVariants({ variant }),
        down && !props.disabled && !busy && pressedClass[kind],
        busy && "opacity-90",
        off && "border-border bg-disabled",
        className,
      )}
      {...props}
      disabled={props.disabled || busy}
      style={[pressStyle, !off && shadowFor(kind), { borderCurve: "continuous" }, style]}
      onPressIn={(e: GestureResponderEvent) => {
        pressIn();
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        pressOut();
        onPressOut?.(e);
      }}
    />
  );
}

export function Card({ className, ...props }: ComponentProps<typeof View>) {
  // Hairline plus a soft shadow (boxShadow draws on Android too).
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

/** The soft card shadow, for white cards and raised pills. */
export const raised = shadow.card;
