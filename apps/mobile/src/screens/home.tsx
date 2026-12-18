import { formatQuantity } from "@crusherdesk/i18n";
import { formatReg } from "@crusherdesk/shared";
import { ScrollView, StyleSheet, View } from "react-native";
import { CabinButton, CabinCard, CabinText, palette, type T } from "../components/cabin.tsx";
import { Trend, Volume } from "../components/dispatch.tsx";
import { Stat, StatGrid } from "../components/kit.tsx";
import type { activity } from "../core/activity.ts";
import { type todayTrips, tripCounts } from "../core/operations.ts";
import type { Receipt } from "../core/trip.ts";

type Entry = ReturnType<typeof todayTrips>[number];

/** Cabin home: today's count, the latest trips with reprint. */
export function HomeScreen({
  t,
  subtitle,
  entries,
  week,
  language,
  printer,
  printing,
  onToday,
  onPrint,
}: {
  t: T;
  subtitle: string;
  entries: Entry[];
  week?: ReturnType<typeof activity>;
  language: "en" | "hi" | "mr";
  printer: boolean;
  printing: boolean;
  onToday: () => void;
  onPrint: (receipt: Receipt) => void;
}) {
  const { live, unprinted } = tripCounts(entries);
  return (
    <ScrollView contentContainerStyle={styles.body}>
      <View>
        <CabinText strong accessibilityRole="header" style={styles.title}>
          {t("dashboard.operatorTitle")}
        </CabinText>
        <CabinText style={styles.sub}>{subtitle}</CabinText>
      </View>
      <StatGrid>
        <Stat icon="truck" testID="cabin-home-trips" label={t("cabin.page.today")} value={live} />
        {printer ? (
          <Stat
            icon="printer"
            label={t("cabin.notPrinted")}
            value={unprinted}
            tone={unprinted > 0 ? "warning" : undefined}
          />
        ) : (
          <Stat
            icon="layers"
            label={t("dashboard.brassSold")}
            value={formatQuantity(
              entries.reduce(
                (n, e) =>
                  n +
                  (e.receipt?.slip.items.reduce((a, i) => a + (i.unit === "brass" ? i.qtyMilli : 0), 0) ?? 0),
                0,
              ),
            )}
          />
        )}
      </StatGrid>
      {week && (
        <>
          <Trend summary={week} t={t} priced={false} language={language} />
          <Volume summary={week} t={t} />
        </>
      )}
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
          const waiting = printer && Boolean(receipt && receipt.status !== "printed");
          const plain = String(row.vehicleReg ?? receipt?.slip.vehicleReg ?? "");
          const reg = plain ? formatReg(plain) : t("challan.customerVehicle");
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
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: palette.border,
  },
  rowWaiting: { backgroundColor: palette.background },
  sub: { fontSize: 14, color: palette.secondary },
});
