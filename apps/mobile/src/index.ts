import "./global.css";
import { registerRootComponent } from "expo";
import { getRandomValues } from "expo-crypto";
import { App } from "./App.tsx";

if (typeof globalThis.crypto?.getRandomValues !== "function") {
  if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: {} });
  Object.defineProperty(globalThis.crypto, "getRandomValues", { value: getRandomValues });
}
registerRootComponent(App);
