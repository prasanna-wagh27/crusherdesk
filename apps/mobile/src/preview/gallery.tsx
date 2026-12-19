/**
 * Design preview of the shared blocks with sample data (`?view=blocks`): dashboard figures, quick
 * actions, trip and cash lists and the bottom bar. Not part of the Android app.
 */
import { translator } from "@crusherdesk/i18n";
import { View } from "react-native";
import {
  CashEntryRow,
  FilterPillBar,
  IconButton,
  KpiCard,
  KpiGrid,
  ListSection,
  QuickActionGrid,
  TripListItem,
} from "../components/blocks.tsx";
import { TabBar } from "../components/cabin.tsx";
import { Page, Segmented } from "../components/kit.tsx";

const t = translator("mr");
const none = () => {};

export function Gallery() {
  return (
    <View className="flex-1 bg-background">
      <Page
        title={t("nav.dashboard")}
        subtitle="गुरु, 17 डिसें · Pune"
        right={<IconButton icon="refresh-cw" label={t("cabin.refresh")} onPress={none} />}
      >
        <KpiGrid>
          <KpiCard icon="truck" label={t("dashboard.tripsToday")} value={18} />
          <KpiCard icon="layers" label={t("dashboard.brassSold")} value="71" />
          <KpiCard
            icon="trending-up"
            label={t("cabin.todaySales")}
            value="₹4,000"
            note={t("mobile.partial")}
          />
          <KpiCard icon="users" label={t("dashboard.totalUdhari")} value="₹4,000" tone="danger" />
        </KpiGrid>
        <QuickActionGrid
          actions={(
            [
              ["diesel", "cabin.page.diesel", "droplet"],
              ["expense", "cabin.cash.expense", "file-minus"],
              ["in", "register.in", "arrow-down-circle"],
              ["out", "register.out", "arrow-up-circle"],
              ["handover", "register.handover", "repeat"],
            ] as const
          ).map(([id, key, icon]) => ({ id, title: t(key), icon, onPress: none }))}
        />
        <Segmented
          value="today"
          options={["today", "yesterday", "week"].map((id) => ({ id, title: t(`trips.${id}`) }))}
          onChange={none}
        />
        <FilterPillBar
          pills={["customer", "material", "payment", "status"].map((id) => ({
            id,
            title: id === "material" ? "२० mm खडी" : t(`trips.${id}`),
            active: id === "material",
            onPress: none,
          }))}
          clear={{ id: "clear", title: t("trips.clear"), active: true, onPress: none }}
        />
        <ListSection flush accent title={t("trips.today")} right={`₹4,000 · ${t("common.trips", { n: 3 })}`}>
          <TripListItem
            title="ओम crusher"
            time="4:56 PM"
            material="१० mm खडी · 5 ब्रास"
            vehicle="MH-12-DEMO-02"
            amount="₹2,500"
            tags={[{ title: t("payment.cash"), tone: "success" }]}
          />
          <TripListItem
            title="मुळा डेव्हलपर्स"
            time="4:53 PM"
            material="२० mm खडी · 6 ब्रास"
            vehicle="MH-12-DEMO-02"
            amount="₹1,500"
            tone="warning"
            attention
            tags={[{ title: t("payment.credit"), tone: "warning" }]}
          />
          <TripListItem
            title="ओम crusher"
            time="4:52 PM"
            material="१० mm खडी · 2 ब्रास"
            vehicle="MH-12-DEMO-01"
            amount={null}
            attention
            tags={[{ title: t("trips.noRate"), tone: "muted", icon: "tag" }]}
          />
        </ListSection>
        <ListSection title="आज" right="₹10,000">
          <CashEntryRow kind="in" title="ओम crusher" detail="11:57 AM · रोख" amount="₹5,000" />
          <CashEntryRow kind="out" title="पुणे कन्स्ट्रक्शन" detail="10:43 AM · UPI" amount="₹5,000" />
          <CashEntryRow kind="expense" title="चहा-नाश्ता" detail="9:10 AM · रोख" amount="₹500" struck />
        </ListSection>
      </Page>
      <TabBar
        main={{ id: "trip", testID: "trip", title: t("trip.title"), icon: "plus", onPress: none }}
        tabs={[
          {
            id: "home",
            testID: "home",
            title: t("cabin.tab.home"),
            icon: "home",
            selected: true,
            onPress: none,
          },
          { id: "today", testID: "today", title: t("cabin.tab.trips"), icon: "truck", onPress: none },
          { id: "customers", testID: "c", title: t("nav.customers"), icon: "users", onPress: none },
          { id: "more", testID: "more", title: t("nav.more"), icon: "more-horizontal", onPress: none },
        ]}
      />
    </View>
  );
}
