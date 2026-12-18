import { formatReg, isValidReg, normalizeReg } from "@crusherdesk/shared";
import { Text, View } from "react-native";
import { PickerSheet, SelectBox } from "./app.tsx";
import type { IconName, T } from "./cabin.tsx";

/**
 * A dropdown on the money, diesel and boulder screens. It is the app's one SelectBox with an
 * optional caption above it, so every dropdown in the app looks and behaves the same.
 */
export function SelectField({
  title,
  icon,
  onPress,
  disabled,
  testID,
  highlight,
  empty,
  label,
  hint,
}: {
  title: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  highlight?: boolean;
  empty?: boolean;
  /** Small caption above the box (Vehicle, Supplier). */
  label?: string;
  /** Kept for older callers; dropdowns are no longer coloured. */
  tone?: string;
  /** Grey line under the value (phone, last trip). */
  hint?: string;
}) {
  const box = (
    <SelectBox
      value={empty ? undefined : title}
      placeholder={title}
      highlight={!!highlight}
      hint={hint}
      icon={icon}
      onPress={onPress}
      {...(disabled ? { disabled } : {})}
      {...(testID ? { testID } : {})}
    />
  );
  if (!label) return box;
  return (
    <View className="gap-2">
      <Text className="text-sm font-strong text-muted-foreground">{label}</Text>
      {box}
    </View>
  );
}

export type SelectOption = { id: string; title: string; hint?: string; icon?: IconName; tone?: string };

/**
 * The list behind a SelectField. It is the app's one PickerSheet: search on top, one row per
 * choice, the picked one ticked, and "+ Add" for a name or vehicle number that isn't there yet.
 */
export function SelectionSheet({
  t,
  title,
  options,
  choose,
  close,
  placeholder,
  plate,
  add,
  current,
  addLabel,
  testID,
  empty,
  icon,
  searchable = true,
}: {
  t: T;
  title: string;
  options: SelectOption[];
  choose: (id: string) => void;
  close: () => void;
  placeholder?: string;
  /** Vehicle numbers: shown as MH-06-AT-8766, searched without spaces or dashes. */
  plate?: boolean;
  /** Called with the search text. For plates, only a new valid number can be added. */
  add?: (term: string) => void;
  current?: string;
  addLabel?: string;
  testID?: string;
  /** Shown when there is nothing at all to choose and nothing can be added (ask the office). */
  empty?: string;
  /** Icon for rows without their own. */
  icon?: IconName;
  /** A short fixed list (transaction types) needs no search box. */
  searchable?: boolean;
}) {
  return (
    <PickerSheet
      open
      title={title}
      searchPlaceholder={placeholder ?? t("common.search")}
      options={options.map((o) => ({
        id: o.id,
        title: plate ? formatReg(o.title) : o.title,
        hint: o.hint,
        icon: plate ? undefined : o.icon,
      }))}
      current={current}
      onChoose={choose}
      onClose={close}
      emptyText={empty ?? t("mobile.add.none")}
      vehicle={!!plate}
      icon={plate ? "truck" : icon}
      searchable={searchable}
      testID={testID}
      {...(add
        ? {
            add: plate
              ? {
                  label: (typed: string) =>
                    typed
                      ? t("mobile.add.plate", { plate: formatReg(normalizeReg(typed)) })
                      : t("mobile.add.vehicle"),
                  onAdd: add,
                  valid: isValidReg,
                  hint: t("mobile.add.typePlate"),
                }
              : {
                  label: (typed: string) =>
                    typed ? t("mobile.add.named", { name: typed }) : (addLabel ?? t("mobile.add.new")),
                  onAdd: add,
                },
          }
        : {})}
    />
  );
}
