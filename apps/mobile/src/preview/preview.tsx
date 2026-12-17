/**
 * Design preview: the real screens with sample data, for checking the look in a browser
 * (`pnpm --filter @crusherdesk/mobile preview`). Not part of the Android app.
 */
import { translator } from "@crusherdesk/i18n";
import Feather from "@expo/vector-icons/Feather";
import { useFonts } from "expo-font";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GluestackUIProvider } from "../components/ui/gluestack-ui-provider/index.tsx";
import type { Plant } from "../core/trip.ts";
import { TripScreen } from "../screens/trip-screen.tsx";
import { Components } from "./components.tsx";
import { Gallery } from "./gallery.tsx";

const t = translator("mr");
const plant: Plant = {
  id: "p1",
  name: "श्री गणेश स्टोन क्रशर",
  address: null,
  code: "SG",
  mode: "brass_only",
  state: "27",
  gst: false,
  royaltyMode: "off",
  billRoyalty: false,
  printAmounts: false,
  language: "mr",
  paper: "58",
  copies: 1,
  defaultUnit: "brass",
};
const vehicles = ["MH20AT8766", "MH20Z6666", "MH20EL4521", "MH21BH1290", "MH20CT0457", "MH28AB7310"].map(
  (reg, i) => ({ id: `v${i}`, reg, tare: null, capacity: null }),
);
const parties = [
  ["सुरेश पाटील", "वाळूज"],
  ["गणेश कन्स्ट्रक्शन", "चिकलठाणा"],
  ["महालक्ष्मी बिल्डर्स", "पैठण रोड"],
  ["राजू जाधव", "करमाड"],
].map(([name, address], i) => ({
  id: `c${i}`,
  name: name as string,
  address,
  phone: null,
  gst: 0,
  state: "27",
  credit: "ok" as const,
}));
const materials = [
  ["खडी 20 मिमी", "m1"],
  ["खडी 10 मिमी", "m2"],
  ["खडी 40 मिमी", "m3"],
  ["क्रश सँड", "m4"],
  ["डस्ट", "m5"],
  ["जीएसबी", "m6"],
].map(([name, id]) => ({
  id: id as string,
  name: name as string,
  unit: "brass" as const,
  factor: 4500,
  rate: null,
  gst: null,
  royalty: null,
}));
const hint = (reg: string, partyName: string) => ({
  reg,
  vehicleId: null,
  partyId: "",
  partyName,
  siteId: null,
  siteName: null,
  materialId: "",
});
const data = {
  vehicles,
  parties,
  materials,
  transporters: [],
  passes: [],
  sites: [],
  hints: [hint("MH20AT8766", "सुरेश पाटील"), hint("MH20Z6666", "गणेश कन्स्ट्रक्शन"), hint("MH20EL4521", "राजू जाधव")],
  recent: [],
};

export function Preview() {
  const [ready] = useFonts({
    CabinNoto: require("../../assets/NotoSansDevanagari-Regular.ttf"),
    CabinNotoMedium: require("../../assets/NotoSansDevanagari-Medium.ttf"),
    CabinNotoSemi: require("../../assets/NotoSansDevanagari-SemiBold.ttf"),
    CabinNotoBold: require("../../assets/NotoSansDevanagari-Bold.ttf"),
    InterRegular: require("../../assets/Inter-Regular.ttf"),
    InterMedium: require("../../assets/Inter-Medium.ttf"),
    InterSemiBold: require("../../assets/Inter-SemiBold.ttf"),
    InterBold: require("../../assets/Inter-Bold.ttf"),
    ...Feather.font,
  });
  if (!ready) return null;
  return (
    <SafeAreaProvider>
      <GluestackUIProvider mode="light">
        {/* The design-system page uses the whole window; the other views are one phone wide. */}
        {globalThis.location?.search.includes("view=components") ? (
          <Components />
        ) : (
          <View className="h-full w-full max-w-[420px] self-center border-x border-border">
            {globalThis.location?.search.includes("view=blocks") ? (
              <Gallery />
            ) : (
              <TripScreen
                t={t}
                plant={plant}
                data={data as unknown as Parameters<typeof TripScreen>[0]["data"]}
                prices={[]}
                hideMoney
                numberAvailable={() => true}
                photosAllowed
                storageWarning={false}
                onSave={async () => {
                  throw new Error("cabin.invalid");
                }}
                capturePhoto={async () => undefined}
                onReceipt={() => {}}
                onClose={() => {}}
                customerEditor={() => null}
              />
            )}
          </View>
        )}
      </GluestackUIProvider>
    </SafeAreaProvider>
  );
}
