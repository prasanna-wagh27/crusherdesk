import { formatReg, normalizeReg } from "@crusherdesk/shared";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { Icon } from "./app.tsx";
import { CabinButton, CabinSheet, CabinText, type IconName, type T, type ToneName } from "./cabin.tsx";
import { IconTile } from "./kit.tsx";

/**
 * A dropdown: a labelled box showing the current choice; tapping it opens a SelectionSheet.
 * An empty box shows its placeholder in grey with an orange chevron.
 */
export function SelectField({
  title,
  icon,
  onPress,
  disabled,
  testID,
  empty,
  label,
  tone = "brand",
  hint,
}: {
  title: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  empty?: boolean;
  /** Small caption above the value (Vehicle, Supplier). */
  label?: string;
  tone?: ToneName;
  /** Grey line under the value (phone, last trip). */
  hint?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ? `${label}: ${title}` : title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      className={`min-h-16 flex-row items-center gap-3 rounded-xl border border-input bg-card px-3 py-2 active:bg-muted ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <IconTile icon={icon} tone={empty ? "blue" : tone} size={40} />
      <View className="min-w-0 flex-1">
        {!!label && <CabinText className="text-sm text-muted-foreground">{label}</CabinText>}
        <CabinText
          strong={!empty}
          numberOfLines={2}
          className={empty ? "text-muted-foreground" : "text-foreground"}
        >
          {title}
        </CabinText>
        {!!hint && (
          <CabinText numberOfLines={1} className="text-sm text-muted-foreground">
            {hint}
          </CabinText>
        )}
      </View>
      <Icon name="chevron-down" tone={empty ? "primary" : "muted-foreground"} />
    </Pressable>
  );
}

export type SelectOption = { id: string; title: string; hint?: string; icon?: IconName; tone?: ToneName };

/**
 * The list behind a dropdown: search on top, one row per choice, the picked one ticked. With `add`,
 * an orange "Add new" button sits at the bottom, and a search that finds nothing offers to add what
 * was typed.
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
  /** Called with the search text. For plates, only a new valid plate can be added. */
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
  const [search, setSearch] = useState("");
  const compact = (text: string) => text.replace(/[\s-]/g, "").toLowerCase();
  const query = compact(search);
  const matches = options.filter((o) => !query || compact(`${o.title} ${o.hint ?? ""}`).includes(query));
  const label = placeholder ?? t("common.search");
  const plateOk =
    !!normalizeReg(search) && !options.some((o) => normalizeReg(o.title) === normalizeReg(search));
  const canAdd = !!add && (!plate || plateOk);
  const addTitle =
    plate && plateOk
      ? t("mobile.add.plate", { plate: formatReg(normalizeReg(search) ?? search.trim()) })
      : search.trim() && !matches.length
        ? t("mobile.add.named", { name: search.trim() })
        : (addLabel ?? t("mobile.add.new"));
  const addButton =
    canAdd && add ? (
      <CabinButton tone="primary" icon="plus" title={addTitle} onPress={() => add(search.trim())} />
    ) : undefined;
  return (
    <CabinSheet
      t={t}
      title={title}
      onClose={close}
      search={
        searchable && (
          <View className="mx-4 mb-2 flex-row items-center gap-2.5 rounded-xl border border-input bg-background px-3">
            <Icon name="search" size={19} tone="muted-foreground" />
            <TextInput
              testID={testID}
              autoCapitalize={plate ? "characters" : "words"}
              autoCorrect={false}
              maxLength={plate ? 20 : 120}
              value={search}
              onChangeText={setSearch}
              placeholder={label}
              accessibilityLabel={label}
              placeholderTextColorClassName="accent-muted-foreground"
              cursorColorClassName="accent-primary"
              className="min-h-14 flex-1 font-sans text-base text-foreground"
            />
            {search.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("common.close")}
                hitSlop={10}
                onPress={() => setSearch("")}
              >
                <Icon name="x" size={18} tone="muted-foreground" />
              </Pressable>
            )}
          </View>
        )
      }
      footer={
        matches.length > 0 && addButton ? (
          <View className="border-t border-border px-4 pt-3 pb-2">{addButton}</View>
        ) : plate && add && !search ? (
          <View className="flex-row items-center gap-2 border-t border-border px-4 pt-3 pb-2">
            <Icon name="plus-circle" size={20} tone="primary" />
            <CabinText className="flex-1">{t("mobile.add.typePlate")}</CabinText>
          </View>
        ) : undefined
      }
    >
      {matches.length > 0 && (
        <View className="overflow-hidden rounded-2xl border border-border">
          {matches.slice(0, 80).map((o, i) => {
            const on = o.id === current;
            const rowIcon = o.icon ?? icon;
            return (
              <Pressable
                key={o.id}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => choose(o.id)}
                className={`min-h-16 flex-row items-center gap-3 px-3 py-2 active:bg-muted ${
                  i ? "border-t border-border" : ""
                } ${on ? "bg-primary-soft" : "bg-card"}`}
              >
                {!plate && rowIcon && <IconTile icon={rowIcon} tone={on ? "brand" : "blue"} size={38} />}
                <View className="min-w-0 flex-1">
                  <CabinText strong numberOfLines={2} style={plate ? { fontSize: 17 } : undefined}>
                    {plate ? formatReg(o.title) : o.title}
                  </CabinText>
                  {!!o.hint && <CabinText className="text-sm text-muted-foreground">{o.hint}</CabinText>}
                </View>
                {on && <Icon name="check" tone="primary" />}
              </Pressable>
            );
          })}
        </View>
      )}
      {matches.length > 80 && (
        <CabinText className="text-sm text-muted-foreground">
          {t("cabin.morePartiesSearch", { n: matches.length - 80 })}
        </CabinText>
      )}
      {matches.length === 0 && (
        <View className="items-center gap-3 px-2 py-6">
          <IconTile icon={search ? "search" : (icon ?? "inbox")} tone="blue" size={52} />
          <CabinText strong className="text-center">
            {search ? t("mobile.add.notFound", { name: search.trim() }) : (empty ?? t("mobile.add.none"))}
          </CabinText>
          {addButton}
          {!addButton && !!add && plate && !!search && (
            <CabinText className="text-sm text-muted-foreground">{t("mobile.add.plateHint")}</CabinText>
          )}
        </View>
      )}
    </CabinSheet>
  );
}
