/**
 * The app's shared building blocks, on gluestack + Uniwind. Screens compose these and add no styles of
 * their own: one look for fields, dropdowns, number boxes and buttons everywhere.
 */

import { normalizeReg } from "@crusherdesk/shared";
import {
  Children,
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
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { withUniwind } from "uniwind";
import { type DropdownAnchor as Anchor, dropdownPosition } from "../core/cabin-ui.ts";
import { glyphs, type IconName, type IconWeight } from "./icons.tsx";
import { ButtonText, Button as UIButton } from "./ui/button/index.tsx";
import { Input, InputField, InputSlot } from "./ui/input/index.tsx";
import { raised, shadow, smooth } from "./ui/primitives.tsx";

export type { IconName };

// Phosphor glyphs take `color`; Uniwind fills it from `colorClassName`.
const glyph = (props: { name: IconName; size: number; weight: IconWeight; color?: string }) => {
  const Glyph = glyphs[props.name];
  return <Glyph size={props.size} weight={props.weight} color={props.color} />;
};
const StyledIcon = withUniwind(glyph);
// Tailwind scans complete class names when building the Android bundle.
const iconColors = {
  foreground: "accent-foreground",
  "muted-foreground": "accent-muted-foreground",
  subtle: "accent-subtle",
  input: "accent-input",
  primary: "accent-primary",
  "primary-foreground": "accent-primary-foreground",
  destructive: "accent-destructive",
  success: "accent-success",
  "disabled-foreground": "accent-disabled-foreground",
  faint: "accent-faint",
  "accent-foreground": "accent-accent-foreground",
} as const;

/** A Phosphor icon coloured by a theme class: `tone="primary"` → the brand orange. */
export function Icon({
  name,
  size = 20,
  tone = "foreground",
  weight = "regular",
}: {
  name: IconName;
  size?: number;
  tone?: keyof typeof iconColors;
  weight?: IconWeight;
}) {
  return <StyledIcon name={name} size={size} weight={weight} colorClassName={iconColors[tone]} />;
}

/** Full-height screen: title bar with ×, scrolling body, and a fixed footer (a StickyFormFooter). */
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
            className="h-12 w-12 items-center justify-center rounded-xl active:bg-muted"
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
        contentContainerClassName="gap-3 p-4 pb-8"
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {footer}
    </View>
  );
}

/** A labelled block in a form. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <Text className="font-mid text-sm text-muted-foreground">{label}</Text>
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
  /** `soft` is the borderless grey button for use inside a white card. */
  variant?: "primary" | "outline" | "soft" | "ghost" | "destructive";
  disabled?: boolean;
  icon?: IconName;
  testID?: string;
  className?: string;
}) {
  const variants = {
    primary: "default",
    outline: "outline",
    soft: "secondary",
    ghost: "ghost",
    destructive: "destructive",
  } as const;
  return (
    <UIButton
      variant={variants[variant]}
      isDisabled={disabled}
      onPress={onPress}
      testID={testID}
      className={`${icon ? "gap-1.5 pl-3 pr-4 " : ""}${disabled ? "bg-disabled border-disabled " : ""}${className ?? ""}`}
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

const DropdownContext = createContext<{ current: Anchor | null } | null>(null);
export function DropdownScope({ children }: { children: ReactNode }) {
  const anchor = useRef<Anchor | null>(null);
  return <DropdownContext.Provider value={anchor}>{children}</DropdownContext.Provider>;
}
export function useDropdownPress() {
  const anchor = useContext(DropdownContext);
  return (open: () => void) => (event: GestureResponderEvent) => {
    if (!anchor) return open();
    event.currentTarget.measureInWindow((left, top, width, height) => {
      // Android measures from under the status bar but the menu's modal is drawn from the top of the screen;
      // without the shift the menu opened a status bar's height too high, over its own chip.
      const y = top + (Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0);
      anchor.current = width > 0 && height > 0 ? { top: y, bottom: y + height, left, width } : null;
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
            ...shadow.overlay,
            ...dropdownPosition(anchor, width, height, top, end),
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
  open,
  highlight,
  testID,
}: {
  value?: string | undefined;
  icon?: IconName;
  placeholder: string;
  hint?: string | undefined;
  onPress: () => void;
  disabled?: boolean;
  /** Its picker is showing: orange border, as on a focused input. */
  highlight?: boolean;
  open?: boolean;
  testID?: string;
}) {
  const press = useDropdownPress()(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ?? placeholder}
      accessibilityState={{ disabled, expanded: !!open }}
      disabled={disabled}
      onPress={press}
      testID={testID}
      // 1px at rest, 1.5px open: the padding gives back the half pixel so nothing shifts.
      style={[smooth, disabled ? undefined : open || highlight ? focusRing : shadow.field]}
      className={`min-h-12 flex-row items-center gap-2.5 rounded-xl py-1.5 ${
        disabled
          ? "border border-border bg-disabled px-[16.5px]"
          : open || highlight
            ? "border-[1.5px] border-primary bg-card px-4"
            : "border-[1px] border-input bg-card px-[16.5px] active:bg-muted"
      }`}
    >
      {icon && <Icon name={icon} size={18} tone={value ? "primary" : "faint"} />}
      <View className="flex-1">
        <Text
          numberOfLines={1}
          className={
            value
              ? "font-mid text-[15px] leading-6 text-foreground"
              : "font-sans text-[15px] leading-6 text-faint"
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
      <Icon name="chevron-down" tone="faint" />
    </Pressable>
  );
}

/** Focused or open field: orange border plus a soft orange halo outside it. */
export const focusRing = { boxShadow: "0px 0px 0px 3px rgba(247, 106, 21, 0.14)" } as const;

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
    openEditor?: boolean;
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
        {add && !typed && add.valid && !add.openEditor && (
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
        {add && !typed && (!add.valid || add.openEditor) && (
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
                <Text className="font-sans text-base text-foreground">{o.title}</Text>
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

/** A tap-to-toggle chip: white with a hairline when off; near-black with white text when on. */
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
      hitSlop={4}
      style={disabled ? undefined : raised}
      className={`h-9 justify-center rounded-lg border px-3 ${
        disabled
          ? "border-border bg-disabled"
          : on
            ? "border-inverse bg-inverse"
            : "border-border bg-card active:bg-muted"
      }`}
    >
      <Text
        className={`text-[13px] leading-5 ${
          disabled
            ? "font-sans text-disabled-foreground"
            : on
              ? "font-mid text-inverse-foreground"
              : "font-sans text-inverse"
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
      className="min-h-11 flex-row items-center gap-3"
    >
      <View
        className={`size-[26px] items-center justify-center rounded-[7px] border-[1.5px] ${
          value ? "border-primary bg-primary" : "border-faint bg-card"
        }`}
      >
        {value && <Icon name="check" size={17} weight="bold" tone="primary-foreground" />}
      </View>
      <Text className="font-sans flex-1 text-[15px] leading-6 text-foreground">{label}</Text>
    </Pressable>
  );
}

// Figures in Inter Bold (as `num()` in cabin.tsx, which imports this file); the ₹ at 0.82em in palette.subtle.
const figure = {
  fontFamily: "InterBold",
  fontSize: 24,
  letterSpacing: -0.6,
  includeFontPadding: false,
} as const;
const rupeeSign = {
  fontFamily: "InterSemiBold",
  fontSize: 20,
  color: "#6B7280",
  includeFontPadding: false,
} as const;

/** A number box that opens the phone's own number keyboard. */
export function NumberInput({
  value,
  onChange,
  unit,
  inputRef,
  editable = true,
  placeholder = "0",
  decimals = 0,
  testID,
}: {
  value: string;
  onChange: (value: string) => void;
  unit?: string;
  placeholder?: string;
  inputRef?: Ref<TextInput>;
  editable?: boolean;
  decimals?: number;
  testID?: string;
}) {
  const [focused, setFocused] = useState(false);
  // Rupees read as a grey ₹ before the figure; other units (ब्रास, L) follow it.
  const rupee = unit === "₹";
  return (
    // 1px grey at rest, 1.5px orange with a halo while typing; the padding gives back the half pixel.
    <View
      style={focused ? focusRing : shadow.field}
      className={`h-16 flex-row items-center gap-1.5 rounded-xl bg-card ${
        focused ? "border-[1.5px] border-primary px-4" : "border-[1px] border-input px-[16.5px]"
      }`}
    >
      {rupee && <Text style={rupeeSign}>₹</Text>}
      <TextInput
        value={value}
        ref={inputRef}
        editable={editable}
        onChangeText={(text) => onChange(cleanNumber(text, decimals))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType={decimals ? "decimal-pad" : "number-pad"}
        placeholder={placeholder}
        testID={testID}
        // A faint "0", so an empty box does not read as a typed zero.
        placeholderTextColorClassName="accent-faint"
        style={figure}
        className="h-full min-w-0 flex-1 text-foreground"
      />
      {!!unit && !rupee && <Text className="font-sans text-base text-muted-foreground">{unit}</Text>}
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
    <View className={`h-11 w-11 items-center justify-center rounded-xl ${box}`}>
      <Icon name={icon} tone={color[tone]} />
    </View>
  );
}

/** A small grey heading over a group. */
export function SectionTitle({ children }: { children: string }) {
  return <Text className="px-1 font-mid text-sm text-muted-foreground">{children}</Text>;
}

/** Rows in one white card with a hairline between them, like a settings list. */
export function ListGroup({ title, children }: { title?: string; children: ReactNode }) {
  const rows = Children.toArray(children);
  if (!rows.length) return null;
  return (
    <View className="gap-2">
      {!!title && <SectionTitle>{title}</SectionTitle>}
      <View style={raised} className="overflow-hidden rounded-2xl border border-border bg-card">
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
  const press = useDropdownPress()(onPress);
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
      {!!detail && <Text className="font-mid text-base text-foreground">{detail}</Text>}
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
      {!!unit && <Text className="font-sans text-lg text-muted-foreground">{unit}</Text>}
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
        <Text numberOfLines={1} className={`font-mid text-base ${strike}`}>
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
        <Text className="flex-1 font-mid text-base text-foreground">{title}</Text>
        {!!total && <Text className="font-sans text-base text-muted-foreground">{total}</Text>}
      </View>
      <ListGroup>{children}</ListGroup>
    </View>
  );
}
