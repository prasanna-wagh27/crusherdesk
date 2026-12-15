import { formatQuantity } from "@crusherdesk/i18n";
import { ScrollView, StyleSheet, View } from "react-native";
import { CabinButton, CabinCard, CabinText, palette, type T } from "../components/cabin.tsx";
import type { todayTrips } from "../core/operations.ts";
import type { Receipt } from "../core/trip.ts";

type Entry = ReturnType<typeof todayTrips>[number];

/** Cabin home: today's count, one big New trip button, the latest trips with reprint. */
export function HomeScreen({
  t,
  subtitle,
  entries,
  canTrip,
  printing,
  onNewTrip,
  onToday,
  onPrint,
}: {
  t: T;
  subtitle: string;
  entries: Entry[];
  canTrip: boolean;
  printing: boolean;
  onNewTrip: () => void;
  onToday: () => void;
  onPrint: (receipt: Receipt) => void;
}) {
  const unprinted = entries.filter((e) => e.receipt && e.receipt.status !== "printed").length;
  return (
    <ScrollView contentContainerStyle={styles.body}>
      <View>
        <CabinText strong accessibilityRole="header" style={styles.title}>
          {t("dashboard.operatorTitle")}
        </CabinText>
        <CabinText style={styles.sub}>{subtitle}</CabinText>
      </View>
      {canTrip && (
        <CabinButton
          testID="cabin-home-new-trip"
          tone="primary"
          height={72}
          title={`+  ${t("trip.title")}`}
          onPress={onNewTrip}
        />
      )}
      <View style={styles.stats}>
        <CabinCard style={styles.stat}>
          <CabinText style={styles.statLabel}>{t("cabin.page.today")}</CabinText>
          <CabinText strong testID="cabin-home-trips" style={styles.statValue}>
            {entries.length}
          </CabinText>
        </CabinCard>
        <CabinCard style={styles.stat}>
          <CabinText style={styles.statLabel}>{t("cabin.notPrinted")}</CabinText>
          <CabinText strong style={[styles.statValue, unprinted > 0 && { color: palette.amber }]}>
            {unprinted}
          </CabinText>
        </CabinCard>
      </View>
      <CabinCard style={styles.list}>
        <View style={styles.listHead}>
          <CabinText strong style={styles.listTitle}>
            {t("cabin.page.today")}
          </CabinText>
          {entries.length > 5 && (
            <CabinButton title={t("cabin.seeAll")} onPress={onToday} height={44} style={styles.seeAll} />
          )}
        </View>
        {entries.length === 0 && <CabinText style={styles.empty}>{t("cabin.noTripsToday")}</CabinText>}
        {entries.slice(0, 5).map(({ id, row, receipt }) => {
          const item = receipt?.slip.items[0];
          const waiting = Boolean(receipt && receipt.status !== "printed");
          const reg = String(row.vehicleReg ?? receipt?.slip.vehicleReg ?? "—");
          const party = String(row.partyName ?? receipt?.slip.partyName ?? "");
          const qty = item ? `${formatQuantity(item.qtyMilli)} ${t(`units.${item.unit}`)}` : "";
          return (
            <View key={id} style={[styles.row, waiting && styles.rowWaiting]}>
              <View style={styles.flex}>
                <CabinText strong numberOfLines={1}>
                  {reg}
                </CabinText>
                <CabinText numberOfLines={1} style={styles.sub}>
                  {waiting ? t("cabin.notPrinted") : [party, item?.materialName].filter(Boolean).join(" · ")}
                </CabinText>
              </View>
              {waiting && receipt ? (
                <CabinButton
                  title={t("cabin.print")}
                  height={44}
                  disabled={printing}
                  onPress={() => onPrint(receipt)}
                />
              ) : (
                !!qty && <CabinText strong>{qty}</CabinText>
              )}
            </View>
          );
        })}
      </CabinCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 14, gap: 12 },
  title: { fontSize: 24, lineHeight: 32 },
  flex: { flex: 1, minWidth: 0 },
  stats: { flexDirection: "row", gap: 10 },
  stat: { flex: 1, paddingHorizontal: 14, paddingVertical: 12 },
  statLabel: { fontSize: 14, color: palette.secondary },
  statValue: { fontSize: 30, lineHeight: 38 },
  list: { overflow: "hidden" },
  listHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    minHeight: 52,
  },
  listTitle: { fontSize: 17 },
  seeAll: { borderWidth: 0 },
  empty: { paddingHorizontal: 14, paddingBottom: 14, color: palette.secondary },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    minHeight: 60,
    borderTopWidth: 1,
    borderTopColor: palette.border,
  },
  rowWaiting: { backgroundColor: "#FFF9E6" },
  sub: { fontSize: 14, color: palette.secondary },
});
