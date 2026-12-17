/**
 * The app's shared building blocks, on gluestack + Uniwind. Screens compose these and add no styles of
 * their own: one look for fields, dropdowns, number boxes and buttons everywhere.
 */

import { normalizeReg } from "@crusherdesk/shared";
import Feather from "@expo/vector-icons/Feather";
import { type ComponentProps, type ReactNode, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { withUniwind } from "uniwind";
import {
  Actionsheet,
  ActionsheetBackdrop,
  ActionsheetContent,
  ActionsheetDragIndicator,
  ActionsheetDragIndicatorWrapper,
  ActionsheetScrollView,
} from "./ui/actionsheet/index.tsx";
import { ButtonText, Button as UIButton } from "./ui/button/index.tsx";
import { Input, InputField, InputSlot } from "./ui/input/index.tsx";

export type IconName = ComponentProps<typeof Feather>["name"];
const StyledIcon = withUniwind(Feather);

/** A Feather icon coloured by a theme class: `tone="primary"` → the brand orange. */
export function Icon({
  name,
  size = 20,
  tone = "foreground",
}: {
  name: IconName;
  size?: number;
  tone?: "foreground" | "muted-foreground" | "primary" | "primary-foreground" | "destructive" | "success";
}) {
  return <StyledIcon name={name} size={size} colorClassName={`accent-${tone}`} />;
}

/** Full-height screen: title bar with ×, scrolling body, and a fixed footer for the main action. */
export function Screen({
  title,
  onClose,
  closeLabel,
  footer,
  children,
}: {
  title: string;
  onClose?: () => void;
  closeLabel?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="flex-1 bg-background">
      <View className="h-14 flex-row items-center gap-1 border-b border-border bg-card px-2">
        {onClose && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={closeLabel}
            onPress={onClose}
            className="h-12 w-12 items-center justify-center rounded-full active:bg-muted"
          >
            <Icon name="x" size={24} />
          </Pressable>
        )}
        <Text accessibilityRole="header" className="flex-1 text-lg font-strong text-foreground">
          {title}
        </Text>
      </View>
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-5 p-4"
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {footer && <View className="gap-2 border-t border-border bg-card p-4">{footer}</View>}
    </View>
  );
}

/** A labelled block in a form. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <Text className="text-sm font-strong text-muted-foreground">{label}</Text>
      {children}
      {!!hint && <Text className="font-sans text-sm text-muted-foreground">{hint}</Text>}
    </View>
  );
}

/** The app's button. `primary` is orange with white text; `outline` is white with a grey border. */
export function Button({
  title,
  onPress,
  variant = "primary",
  disabled,
  icon,
  testID,
  className,
}: {
  title: string;
  onPress: () => void;
  variant?: "primary" | "outline" | "ghost" | "destructive";
  disabled?: boolean;
  icon?: IconName;
  testID?: string;
  className?: string;
}) {
  const variants = {
    primary: "default",
    outline: "outline",
    ghost: "ghost",
    destructive: "destructive",
  } as const;
  return (
    <UIButton
      variant={variants[variant]}
      isDisabled={disabled}
      onPress={onPress}
      testID={testID}
      className={className}
    >
      {icon && (
        <Icon
          name={icon}
          tone={variant === "primary" || variant === "destructive" ? "primary-foreground" : "primary"}
        />
      )}
      <ButtonText numberOfLines={1}>{title}</ButtonText>
    </UIButton>
  );
}

/**
 * A dropdown box: shows the choice, or the placeholder in grey when empty. Tapping opens a PickerSheet.
 */
export function SelectBox({
  value,
  placeholder,
  hint,
  onPress,
  disabled,
  testID,
}: {
  value?: string | undefined;
  placeholder: string;
  hint?: string | undefined;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ?? placeholder}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      className={`min-h-14 flex-row items-center gap-3 rounded-xl border bg-card px-4 py-2 active:bg-muted ${
        disabled ? "border-border opacity-50" : "border-input"
      }`}
    >
      <View className="flex-1">
        <Text
          numberOfLines={1}
          className={value ? "text-lg font-strong text-foreground" : "font-sans text-base text-muted-foreground"}
        >
          {value ?? placeholder}
        </Text>
        {!!hint && (
          <Text numberOfLines={1} className="font-sans text-sm text-muted-foreground">
            {hint}
          </Text>
        )}
      </View>
      <Icon name="chevron-down" tone="muted-foreground" />
    </Pressable>
  );
}

export type PickerOption = { id: string; title: string; hint?: string | undefined };

/**
 * The list behind a SelectBox: search at the top, one row per choice, the current one ticked.
 * With `add`, typing a name that isn't in the list offers "+ Add …" as the first row, and an
 * empty list shows the add button straight away.
 */
export function PickerSheet({
  open,
  title,
  searchPlaceholder,
  options,
  current,
  onChoose,
  onClose,
  add,
  emptyText,
  vehicle,
}: {
  open: boolean;
  title: string;
  searchPlaceholder: string;
  options: PickerOption[];
  current?: string | undefined;
  onChoose: (id: string) => void;
  onClose: () => void;
  /** `label(typed)` is the add row's text; `onAdd(typed)` runs on tap. */
  add?: {
    label: (typed: string) => string;
    onAdd: (typed: string) => void;
    valid?: (typed: string) => boolean;
  };
  emptyText: string;
  /** Vehicle numbers: search ignores spaces and dashes and types capitals. */
  vehicle?: boolean;
}) {
  const [search, setSearch] = useState("");
  const key = (s: string) => (vehicle ? normalizeReg(s) : s.trim().toLowerCase());
  const typed = key(search);
  const shown = typed
    ? options.filter((o) => key(`${o.title} ${o.hint ?? ""}`).includes(typed) || key(o.id).includes(typed))
    : options;
  const exact = options.some((o) => key(o.title) === typed || key(o.id) === typed);
  const canAdd = !!add && !!typed && !exact && (add.valid?.(search) ?? true);
  function close() {
    setSearch("");
    onClose();
  }
  return (
    <Actionsheet isOpen={open} onClose={close} snapPoints={[85]}>
      <ActionsheetBackdrop />
      <ActionsheetContent className="items-stretch gap-3 bg-card px-4 pb-6">
        <ActionsheetDragIndicatorWrapper>
          <ActionsheetDragIndicator />
        </ActionsheetDragIndicatorWrapper>
        <Text className="text-lg font-strong text-foreground">{title}</Text>
        <Input>
          <InputSlot className="pl-1">
            <Icon name="search" tone="muted-foreground" />
          </InputSlot>
          <InputField
            value={search}
            onChangeText={setSearch}
            placeholder={searchPlaceholder}
            autoCapitalize={vehicle ? "characters" : "words"}
            autoCorrect={false}
          />
        </Input>
        <ActionsheetScrollView keyboardShouldPersistTaps="handled" contentContainerClassName="gap-1">
          {canAdd && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                add.onAdd(search.trim());
                setSearch("");
              }}
              className="min-h-14 flex-row items-center gap-3 rounded-xl bg-primary-soft px-3 active:opacity-80"
            >
              <Icon name="plus" tone="primary" />
              <Text className="flex-1 text-base font-strong text-accent-foreground">
                {add.label(search.trim())}
              </Text>
            </Pressable>
          )}
          {shown.map((o) => {
            const on = o.id === current;
            return (
              <Pressable
                key={o.id}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  setSearch("");
                  onChoose(o.id);
                }}
                className={`min-h-14 flex-row items-center gap-3 rounded-xl px-3 active:bg-muted ${on ? "bg-muted" : ""}`}
              >
                <View className="flex-1 py-2">
                  <Text className="text-base font-strong text-foreground">{o.title}</Text>
                  {!!o.hint && (
                    <Text numberOfLines={1} className="font-sans text-sm text-muted-foreground">
                      {o.hint}
                    </Text>
                  )}
                </View>
                {on && <Icon name="check" tone="primary" />}
              </Pressable>
            );
          })}
          {!shown.length && !canAdd && (
            <Text className="font-sans py-6 text-center text-base text-muted-foreground">{emptyText}</Text>
          )}
          {!options.length && add && !typed && (
            <Button variant="outline" icon="plus" title={add.label("")} onPress={() => add.onAdd("")} />
          )}
        </ActionsheetScrollView>
      </ActionsheetContent>
    </Actionsheet>
  );
}

/** A tap-to-toggle chip: orange with white text when on, white with a grey border when off. */
export function Chip({
  title,
  on,
  onPress,
  disabled,
  role = "button",
  testID,
}: {
  title: string;
  on?: boolean;
  onPress: () => void;
  disabled?: boolean;
  role?: "button" | "radio";
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole={role}
      accessibilityState={role === "radio" ? { checked: !!on, disabled } : { selected: !!on, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-12 justify-center rounded-xl border px-4 ${
        on ? "border-primary bg-primary" : "border-input bg-card active:bg-muted"
      } ${disabled ? "opacity-50" : ""}`}
    >
      <Text className={`text-base font-strong ${on ? "text-primary-foreground" : "text-foreground"}`}>
        {title}
      </Text>
    </Pressable>
  );
}

/** Chips in a wrapping row. */
export function ChipRow({ children }: { children: ReactNode }) {
  return <View className="flex-row flex-wrap gap-2">{children}</View>;
}

/** Pick one of a few short options (material, unit). */
export function Choices({
  options,
  value,
  onChange,
}: {
  options: PickerOption[];
  value?: string | undefined;
  onChange: (id: string) => void;
}) {
  return (
    <ChipRow>
      {options.map((o) => (
        <Chip key={o.id} role="radio" title={o.title} on={o.id === value} onPress={() => onChange(o.id)} />
      ))}
    </ChipRow>
  );
}

/** A yes/no line with a tick box. */
export function Check({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      className="min-h-12 flex-row items-center gap-3"
    >
      <View
        className={`h-6 w-6 items-center justify-center rounded-md border-2 ${
          value ? "border-primary bg-primary" : "border-input bg-card"
        }`}
      >
        {value && <Icon name="check" size={16} tone="primary-foreground" />}
      </View>
      <Text className="font-sans flex-1 text-base text-foreground">{label}</Text>
    </Pressable>
  );
}

/** A number box that opens the phone's own number keyboard. */
export function NumberInput({
  value,
  onChange,
  unit,
  placeholder = "0",
  decimals = 0,
  testID,
}: {
  value: string;
  onChange: (value: string) => void;
  unit?: string;
  placeholder?: string;
  decimals?: number;
  testID?: string;
}) {
  function clean(text: string) {
    const digits = text.replace(decimals ? /[^0-9.]/g : /[^0-9]/g, "");
    const [whole = "", ...rest] = digits.split(".");
    if (!decimals || !rest.length) return whole.slice(0, 7);
    return `${whole.slice(0, 7)}.${rest.join("").slice(0, decimals)}`;
  }
  return (
    <View className="h-16 flex-row items-center rounded-xl border border-input bg-card px-4">
      <TextInput
        value={value}
        onChangeText={(text) => onChange(clean(text))}
        keyboardType={decimals ? "decimal-pad" : "number-pad"}
        placeholder={placeholder}
        testID={testID}
        className="h-full flex-1 text-2xl font-strong text-foreground placeholder:text-muted-foreground"
      />
      {!!unit && <Text className="text-base font-strong text-muted-foreground">{unit}</Text>}
    </View>
  );
}

/** A white card that groups related fields. */
export function Card({ children }: { children: ReactNode }) {
  return <View className="gap-5 rounded-2xl border border-border bg-card p-4">{children}</View>;
}
