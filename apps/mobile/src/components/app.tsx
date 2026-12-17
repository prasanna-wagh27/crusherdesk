/**
 * The app's shared building blocks, on gluestack + Uniwind. Screens compose these and add no styles of
 * their own: one look for fields, dropdowns, number boxes and buttons everywhere.
 */

import { normalizeReg } from "@crusherdesk/shared";
import Feather from "@expo/vector-icons/Feather";
import {
  Children,
  type ComponentProps,
  type ComponentRef,
  createContext,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type GestureResponderEvent,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { withUniwind } from "uniwind";
import { ButtonText, Button as UIButton } from "./ui/button/index.tsx";
import { Input, InputField, InputSlot } from "./ui/input/index.tsx";

export type IconName = ComponentProps<typeof Feather>["name"];
const StyledIcon = withUniwind(Feather);
// Tailwind scans complete class names when building the Android bundle.
const iconColors = {
  foreground: "accent-foreground",
  "muted-foreground": "accent-muted-foreground",
  primary: "accent-primary",
  "primary-foreground": "accent-primary-foreground",
  destructive: "accent-destructive",
  success: "accent-success",
  "disabled-foreground": "accent-disabled-foreground",
} as const;

/** A Feather icon coloured by a theme class: `tone="primary"` → the brand orange. */
export function Icon({
  name,
  size = 20,
  tone = "foreground",
}: {
  name: IconName;
  size?: number;
  tone?: keyof typeof iconColors;
}) {
  return <StyledIcon name={name} size={size} colorClassName={iconColors[tone]} />;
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
        contentContainerClassName="gap-6 p-4 pb-8"
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {footer && <View className="gap-3 border-t border-border bg-card px-4 pt-3 pb-4">{footer}</View>}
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
      className={disabled ? `bg-disabled border-disabled ${className ?? ""}` : className}
    >
      {icon && (
        <Icon
          name={icon}
          tone={
            disabled
              ? "disabled-foreground"
              : variant === "primary" || variant === "destructive"
                ? "primary-foreground"
                : "primary"
          }
        />
      )}
      <ButtonText numberOfLines={1} className={disabled ? "text-disabled-foreground" : undefined}>
        {title}
      </ButtonText>
    </UIButton>
  );
}

type Anchor = { top: number; bottom: number; left: number; width: number };
const DropdownContext = createContext<{ current: Anchor | null } | null>(null);
export function DropdownScope({ children }: { children: ReactNode }) {
  const anchor = useRef<Anchor | null>(null);
  return <DropdownContext.Provider value={anchor}>{children}</DropdownContext.Provider>;
}
function useDropdownPress(open: () => void) {
  const anchor = useContext(DropdownContext);
  return (event: GestureResponderEvent) => {
    if (!anchor) return open();
    event.currentTarget.measure((_x, _y, width, height, left, top) => {
      anchor.current = { top, bottom: top + height, left, width };
      open();
    });
  };
}

function DropdownMenu({ children, close, title }: { children: ReactNode; close: () => void; title: string }) {
  const ref = useContext(DropdownContext);
  const [anchor] = useState(() => ref?.current);
  useEffect(() => {
    if (ref) ref.current = null;
  }, [ref]);
  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [keyboard, setKeyboard] = useState<number>();
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) => setKeyboard(e.endCoordinates.screenY));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboard(undefined));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const top = insets.top + 8,
    end = Math.min(height - insets.bottom, keyboard ?? height) - 8;
  const below = (anchor?.bottom ?? top) + 4,
    above = (anchor?.top ?? end) - 4;
  const down = end - below >= 250 || end - below >= above - top;
  const room = down ? end - below : above - top;
  const floating = room < 220 || !anchor;
  const maxHeight = Math.max(100, Math.min(360, floating ? end - top : room));
  const w = Math.min(width - 24, Math.max(anchor?.width ?? 0, Math.min(300, width - 24)));
  const left = Math.max(12, Math.min(anchor?.left ?? 12, width - 12 - w));
  return (
    <Modal
      transparent
      visible
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
      animationType="fade"
    >
      <View style={{ flex: 1 }}>
        <Pressable accessibilityLabel={title} onPress={close} className="absolute inset-0 bg-black/10" />
        <View
          accessibilityViewIsModal
          accessibilityLabel={title}
          className="absolute gap-1 rounded-2xl border border-border bg-card p-2"
          style={{
            left,
            width: w,
            maxHeight,
            elevation: 8,
            ...(floating ? { top } : down ? { top: below } : { bottom: height - above }),
          }}
        >
          {children}
        </View>
      </View>
    </Modal>
  );
}

/**
 * A dropdown box: shows the choice, or the placeholder in grey when empty. Tapping opens a PickerSheet.
 */
export function SelectBox({
  value,
  placeholder,
  hint,
  icon,
  onPress,
  disabled,
  testID,
}: {
  value?: string | undefined;
  icon?: IconName;
  placeholder: string;
  hint?: string | undefined;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const press = useDropdownPress(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ?? placeholder}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={press}
      testID={testID}
      className={`min-h-14 flex-row items-center gap-3 rounded-xl border bg-card px-4 py-2 active:bg-muted ${
        disabled ? "border-disabled bg-disabled" : "border-input"
      }`}
    >
      {icon && <Icon name={icon} tone={value ? "primary" : "muted-foreground"} />}
      <View className="flex-1">
        <Text
          numberOfLines={1}
          className={
            value ? "text-lg font-strong text-foreground" : "font-sans text-base text-muted-foreground"
          }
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

export type PickerOption = {
  id: string;
  title: string;
  hint?: string | undefined;
  icon?: IconName | undefined;
};

/**
 * The list behind a SelectBox: search at the top, one row per choice, the current one ticked.
 * With `add`, typing a name that isn't in the list offers "+ Add …" as the first row, and an
 * empty list shows the add button straight away.
 */
type PickerProps = {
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
    /**
     * With `valid`, the new item is typed in the search box (a vehicle number): an add button
     * above the list focuses it, showing this hint, which is repeated while the text isn't valid.
     */
    hint?: string;
  };
  emptyText: string;
  /** Vehicle numbers: search ignores spaces and dashes and types capitals. */
  vehicle?: boolean;
  /** Shown in a round badge at the start of every row without its own icon. */
  icon?: IconName | undefined;
  /** A short fixed list needs no search box. */
  searchable?: boolean;
  testID?: string | undefined;
};
export function PickerSheet({ open, ...props }: PickerProps) {
  return open ? <PickerContents {...props} /> : null;
}
function PickerContents({
  title,
  searchPlaceholder,
  options,
  current,
  onChoose,
  onClose,
  add,
  emptyText,
  vehicle,
  icon,
  searchable = true,
  testID,
}: Omit<PickerProps, "open">) {
  const [search, setSearch] = useState("");
  const key = (s: string) => (vehicle ? normalizeReg(s) : s.trim().toLowerCase());
  const typed = key(search);
  const shown = typed
    ? options.filter(
        (o) => key(`${o.title} ${o.hint ?? ""}`).includes(typed) || (vehicle && key(o.id).includes(typed)),
      )
    : options;
  const exact = options.some((o) => key(o.title) === typed || key(o.id) === typed);
  const canAdd = !!add && !!typed && !exact && (add.valid?.(search) ?? true);
  // A typed-in item (a vehicle number) that isn't complete yet: say what is accepted.
  const typedInvalid = !!add?.valid && !!typed && !exact && !canAdd;
  // gluestack types the field's ref as its props; at runtime it is the TextInput.
  const field = useRef<ComponentRef<typeof InputField>>(null);
  function close() {
    setSearch("");
    onClose();
  }
  function addRow() {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          add?.onAdd(search.trim());
          setSearch("");
        }}
        className="min-h-14 flex-row items-center gap-3 rounded-xl bg-primary-soft px-3 active:opacity-80"
      >
        <Icon name="plus" tone="primary" />
        <Text className="flex-1 text-base font-strong text-accent-foreground">
          {add?.label(search.trim())}
        </Text>
      </Pressable>
    );
  }
  return (
    <DropdownMenu close={close} title={title}>
      {searchable && (
        <Input>
          <InputSlot className="pl-1">
            <Icon name="search" tone="muted-foreground" />
          </InputSlot>
          <InputField
            ref={field}
            value={search}
            onChangeText={setSearch}
            placeholder={searchPlaceholder}
            autoCapitalize={vehicle ? "characters" : "words"}
            autoCorrect={false}
            testID={testID}
            accessibilityLabel={searchPlaceholder}
          />
        </Input>
      )}
      <ScrollView
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        style={{ flexShrink: 1, flexGrow: 0 }}
      >
        {add && !typed && add.valid && (
          // The new item is typed in the search box: this button takes the cabin there.
          <Pressable
            accessibilityRole="button"
            onPress={() => (field.current as unknown as TextInput | null)?.focus()}
            className="min-h-14 flex-row items-center gap-3 rounded-xl bg-primary-soft px-3 py-2 active:opacity-80"
          >
            <Icon name="plus" tone="primary" />
            <View className="flex-1">
              <Text className="text-base font-strong text-accent-foreground">{add.label("")}</Text>
              {!!add.hint && <Text className="font-sans text-sm text-muted-foreground">{add.hint}</Text>}
            </View>
          </Pressable>
        )}
        {add && !typed && !add.valid && (
          <Button variant="outline" icon="plus" title={add.label("")} onPress={() => add.onAdd("")} />
        )}
        {typedInvalid && !!add?.hint && (
          <View className="flex-row items-center gap-2 rounded-xl bg-muted px-3 py-3">
            <Icon name="info" tone="muted-foreground" />
            <Text className="font-sans flex-1 text-base text-foreground">{add.hint}</Text>
          </View>
        )}
        {/* Vehicles: matching trucks come first, so a short number doesn't add a twin by mistake. */}
        {canAdd && !(vehicle && shown.length) && addRow()}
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
              className={`min-h-14 flex-row items-center gap-2 rounded-lg px-2 active:bg-muted ${on ? "bg-primary-soft" : ""}`}
            >
              {(o.icon ?? icon) && (
                <Icon
                  name={(o.icon ?? icon) as IconName}
                  tone={on ? "primary" : "muted-foreground"}
                  size={18}
                />
              )}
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
        {canAdd && vehicle && shown.length > 0 && addRow()}
        {!shown.length && !canAdd && !typedInvalid && (
          <Text className="font-sans py-6 text-center text-base text-muted-foreground">{emptyText}</Text>
        )}
      </ScrollView>
    </DropdownMenu>
  );
}

export function FilterDropdown({
  title,
  active,
  onPress,
}: {
  title: string;
  active: boolean;
  onPress: () => void;
}) {
  const press = useDropdownPress(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={press}
      className={`min-h-14 min-w-0 flex-1 flex-row items-center justify-between gap-1 rounded-xl border px-2 ${active ? "border-primary bg-primary-soft" : "border-input bg-card"}`}
    >
      <Text numberOfLines={1} className="shrink font-strong text-sm text-foreground">
        {title}
      </Text>
      <Icon name="chevron-down" size={16} tone={active ? "primary" : "muted-foreground"} />
    </Pressable>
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
        disabled
          ? "border-disabled bg-disabled"
          : on
            ? "border-primary bg-primary"
            : "border-input bg-card active:bg-muted"
      }`}
    >
      <Text
        className={`text-base font-strong ${
          disabled ? "text-disabled-foreground" : on ? "text-primary-foreground" : "text-foreground"
        }`}
      >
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
  return (
    <View className="h-16 flex-row items-center rounded-xl border border-input bg-card px-4">
      <TextInput
        value={value}
        onChangeText={(text) => onChange(cleanNumber(text, decimals))}
        keyboardType={decimals ? "decimal-pad" : "number-pad"}
        placeholder={placeholder}
        testID={testID}
        placeholderTextColorClassName="accent-muted-foreground"
        className="h-full flex-1 text-2xl font-strong text-foreground"
      />
      {!!unit && <Text className="text-base font-strong text-muted-foreground">{unit}</Text>}
    </View>
  );
}

/** A white card that groups related fields. */
export function Card({ children }: { children: ReactNode }) {
  return <View className="gap-5 rounded-2xl border border-border bg-card p-4">{children}</View>;
}

/** The round icon at the start of a row. `solid` marks the step to do next. */
export function Badge({ icon, tone = "muted" }: { icon: IconName; tone?: "muted" | "primary" | "solid" }) {
  const box = { muted: "bg-muted", primary: "bg-primary-soft", solid: "bg-primary" }[tone];
  const color = { muted: "muted-foreground", primary: "primary", solid: "primary-foreground" } as const;
  return (
    <View className={`h-11 w-11 items-center justify-center rounded-full ${box}`}>
      <Icon name={icon} tone={color[tone]} />
    </View>
  );
}

/** A small grey heading over a group. */
export function SectionTitle({ children }: { children: string }) {
  return <Text className="px-1 text-sm font-strong text-muted-foreground">{children}</Text>;
}

/** Rows in one white card with a hairline between them, like a settings list. */
export function ListGroup({ title, children }: { title?: string; children: ReactNode }) {
  const rows = Children.toArray(children);
  if (!rows.length) return null;
  return (
    <View className="gap-2">
      {!!title && <SectionTitle>{title}</SectionTitle>}
      <View className="overflow-hidden rounded-2xl border border-border bg-card">
        {rows.map((row, i) => (
          <View key={(row as { key?: string }).key ?? i} className={i ? "border-t border-border" : ""}>
            {row}
          </View>
        ))}
      </View>
    </View>
  );
}

/**
 * One tappable row: badge, small label over the chosen value (or the placeholder), and a detail
 * or chevron on the right. `next` marks the step to do now: solid badge and orange placeholder.
 */
export function ListRow({
  icon,
  label,
  value,
  placeholder,
  hint,
  detail,
  next,
  chevron = "chevron-right",
  onPress,
  testID,
}: {
  icon?: IconName;
  label?: string;
  value?: string | undefined;
  placeholder?: string;
  hint?: string | undefined;
  detail?: string | undefined;
  next?: boolean;
  chevron?: IconName;
  onPress: () => void;
  testID?: string;
}) {
  const shown = value || placeholder || "";
  const press = useDropdownPress(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, shown].filter(Boolean).join(": ")}
      onPress={press}
      testID={testID}
      className="min-h-[72px] flex-row items-center gap-3 px-4 py-3 active:bg-muted"
    >
      {icon && <Badge icon={icon} tone={next ? "solid" : value ? "primary" : "muted"} />}
      <View className="flex-1">
        {!!label && <Text className="font-sans text-sm text-muted-foreground">{label}</Text>}
        <Text
          numberOfLines={1}
          className={`text-lg font-strong ${value ? "text-foreground" : next ? "text-primary" : "text-muted-foreground"}`}
        >
          {shown}
        </Text>
        {!!hint && (
          <Text numberOfLines={1} className="font-sans text-sm text-muted-foreground">
            {hint}
          </Text>
        )}
      </View>
      {!!detail && <Text className="text-base font-strong text-foreground">{detail}</Text>}
      <Icon name={chevron} tone="muted-foreground" />
    </Pressable>
  );
}

/** A list row that is a number box: big digits on the phone's own number keyboard, unit on the right. */
export function NumberRow({
  icon,
  label,
  value,
  onChange,
  unit,
  decimals = 0,
  next,
  inputRef,
  testID,
}: {
  icon?: IconName;
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit?: string;
  decimals?: number;
  next?: boolean;
  inputRef?: Ref<TextInput>;
  testID?: string;
}) {
  return (
    <View className="min-h-[88px] flex-row items-center gap-3 px-4 py-3">
      {icon && <Badge icon={icon} tone={next ? "solid" : value ? "primary" : "muted"} />}
      <View className="flex-1">
        <Text className="font-sans text-sm text-muted-foreground">{label}</Text>
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={(text) => onChange(cleanNumber(text, decimals))}
          keyboardType={decimals ? "decimal-pad" : "number-pad"}
          placeholder="0"
          accessibilityLabel={label}
          testID={testID}
          placeholderTextColorClassName="accent-input"
          cursorColorClassName="accent-primary"
          className="h-14 p-0 text-4xl font-strong text-foreground"
        />
      </View>
      {!!unit && <Text className="text-lg font-strong text-muted-foreground">{unit}</Text>}
    </View>
  );
}

/** Digits only, at most 7 whole and `decimals` after the point. */
export function cleanNumber(text: string, decimals: number) {
  const digits = text.replace(decimals ? /[^0-9.]/g : /[^0-9]/g, "");
  const [whole = "", ...rest] = digits.split(".");
  if (!decimals || !rest.length) return whole.slice(0, 7);
  return `${whole.slice(0, 7)}.${rest.join("").slice(0, decimals)}`;
}

/**
 * A numbered step card of a form filled in order. `current` marks the step to do now with an orange
 * number; the others stay grey.
 */
export function Step({
  n,
  title,
  current,
  children,
}: {
  n: number;
  title: string;
  current?: boolean;
  children: ReactNode;
}) {
  return (
    <View className={`gap-4 rounded-2xl border bg-card p-4 ${current ? "border-primary" : "border-border"}`}>
      <View className="flex-row items-center gap-3">
        <View
          className={`h-8 w-8 items-center justify-center rounded-full ${current ? "bg-primary" : "bg-muted"}`}
        >
          <Text
            className={`text-sm font-strong ${current ? "text-primary-foreground" : "text-muted-foreground"}`}
          >
            {n}
          </Text>
        </View>
        <Text className="text-base font-strong text-foreground">{title}</Text>
      </View>
      {children}
    </View>
  );
}

/**
 * A read-only line in a list (a diesel fill, a trip, a payment): badge, title, one grey detail
 * line and the figure on the right. Cancelled rows are struck through. Tappable when given onPress.
 */
export function DataRow({
  icon,
  title,
  hint,
  value,
  sub,
  struck,
  onPress,
  testID,
}: {
  icon?: IconName;
  title: string;
  hint?: string | undefined;
  value?: string | undefined;
  sub?: string | undefined;
  struck?: boolean;
  onPress?: () => void;
  testID?: string;
}) {
  const strike = struck ? "line-through text-muted-foreground" : "text-foreground";
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress}
      onPress={onPress}
      testID={testID}
      className="min-h-16 flex-row items-center gap-3 px-4 py-3 active:bg-muted"
    >
      {icon && <Badge icon={icon} tone="muted" />}
      <View className="flex-1">
        <Text numberOfLines={1} className={`text-base font-strong ${strike}`}>
          {title}
        </Text>
        {!!hint && (
          <Text numberOfLines={2} className="font-sans text-sm text-muted-foreground">
            {hint}
          </Text>
        )}
      </View>
      {(!!value || !!sub) && (
        <View className="items-end">
          {!!value && <Text className={`text-base font-strong ${strike}`}>{value}</Text>}
          {!!sub && <Text className="font-sans text-xs text-muted-foreground">{sub}</Text>}
        </View>
      )}
    </Pressable>
  );
}

/** A date heading (Today, Yesterday, 12 Dec) with the day's total, over that day's rows. */
export function DayGroup({ title, total, children }: { title: string; total?: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2 px-1">
        <Icon name="calendar" size={16} tone="primary" />
        <Text className="flex-1 text-base font-strong text-foreground">{title}</Text>
        {!!total && <Text className="text-base font-strong text-foreground">{total}</Text>}
      </View>
      <ListGroup>{children}</ListGroup>
    </View>
  );
}
