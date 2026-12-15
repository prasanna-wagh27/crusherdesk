import { LocalDatabase } from "@crusherdesk/local-db";
import { newId } from "@crusherdesk/shared";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { requireOptionalNativeModule } from "expo";
import { getRandomBytes } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { launchCameraAsync, requestCameraPermissionsAsync } from "expo-image-picker";
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from "expo-network";
import * as SecureStore from "expo-secure-store";
import { shareAsync } from "expo-sharing";
import { defaultDatabaseDirectory, deleteDatabaseAsync, openDatabaseSync } from "expo-sqlite";
import { Linking, PermissionsAndroid, Platform } from "react-native";
import Bluetooth from "react-native-bluetooth-classic";
import type { Files } from "../core/engine.ts";
import type { PrinterPort } from "../core/printer.ts";
import type { DatabasePort, Vault } from "../core/session.ts";

export function watchConnectivity(setOnline: (online: boolean) => void) {
  let active = true;
  const update = (state: NetworkState) => {
    if (active) setOnline(state.isConnected === true && state.isInternetReachable !== false);
  };
  void getNetworkStateAsync()
    .then(update)
    .catch(() => {
      if (active) setOnline(false);
    });
  const listener = addNetworkStateListener(update);
  return () => {
    active = false;
    listener.remove();
  };
}

const name = (device: string) => `cabin-${device}.db`;
const folder = (device: string) => new Directory(Paths.document, `cabin-${device}`);
export const databases: DatabasePort = {
  open(device) {
    const sql = openDatabaseSync(name(device));
    try {
      return { db: new LocalDatabase(sql), close: () => sql.closeSync() };
    } catch (error) {
      sql.closeSync();
      throw error;
    }
  },
  async wipe(device) {
    const images = folder(device);
    if (images.exists) images.delete();
    if (new File(defaultDatabaseDirectory as string, name(device)).exists)
      await deleteDatabaseAsync(name(device));
  },
};

// Android provides PBKDF2-HMAC-SHA256 from API 26. Older devices and Expo Go
// keep the same derivation in JS. Never retry a failed native verification.
const pinModule =
  Number(Platform.Version) >= 26
    ? requireOptionalNativeModule<{ derive(pin: string, salt: string): Promise<string> }>("CabinPin")
    : null;

export const vault: Vault = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, data) => SecureStore.setItemAsync(key, data),
  remove: (key) => SecureStore.deleteItemAsync(key),
  salt: () => bytesToHex(getRandomBytes(16)),
  async hash(pin, salt) {
    if (pinModule) return pinModule.derive(pin, salt);
    return bytesToHex(await pbkdf2Async(sha256, pin, salt, { c: 120_000, dkLen: 32 }));
  },
};

export function imageFiles(device: string): Files {
  const root = folder(device);
  return {
    capacity: () => ({
      totalBytes: Paths.totalDiskSpace,
      usedBytes: Paths.totalDiskSpace - Paths.availableDiskSpace,
    }),
    async compress(source, limit) {
      // Picker returns the original dimensions. Fit without stretching or upscaling.
      const [width, height, uri] = JSON.parse(source) as [number, number, string];
      if (!width || !height || !uri) throw new Error("Invalid photo source");
      const resize =
        Math.max(width, height) <= limit.maxEdge
          ? []
          : [{ resize: width >= height ? { width: limit.maxEdge } : { height: limit.maxEdge } }];
      root.create({ intermediates: true, idempotent: true });
      try {
        for (const compress of [0.8, 0.64, 0.46, 0.3, 0.16]) {
          const result = await manipulateAsync(uri, resize, { format: SaveFormat.JPEG, compress });
          const file = new File(result.uri);
          const bytes = file.size;
          if (bytes > 0 && bytes <= limit.maxBytes) {
            const target = new File(root, `${newId()}.jpg`);
            file.move(target);
            return {
              localPath: target.uri,
              bytes,
              width: result.width,
              height: result.height,
              mime: "image/jpeg",
            };
          }
          file.delete();
        }
        throw new Error("Photo exceeds supported size");
      } finally {
        const original = new File(uri);
        if (original.exists) original.delete();
      }
    },
    read: (path) => new File(path).arrayBuffer(),
    async remove(_id, path) {
      if (path?.startsWith(`${root.uri.replace(/\/$/, "")}/`)) {
        const file = new File(path);
        if (file.exists) file.delete();
      }
    },
  };
}

export async function takePhoto(device: string, active: () => boolean) {
  if (!(await requestCameraPermissionsAsync()).granted) throw new Error("cabin.cameraPermission");
  const capture = await launchCameraAsync({ mediaTypes: ["images"], quality: 0.85 });
  if (capture.canceled) return undefined;
  const shot = capture.assets[0]!;
  return preservePhoto(device, shot, active);
}

export function preservePhoto(
  device: string,
  shot: { uri: string; width: number; height: number },
  active: () => boolean,
) {
  const original = new File(shot.uri);
  if (!active()) {
    if (original.exists) original.delete();
    return undefined;
  }
  const root = folder(device);
  root.create({ intermediates: true, idempotent: true });
  const target = new File(root, `source-${newId()}.jpg`);
  original.move(target);
  return JSON.stringify([shot.width, shot.height, target.uri]);
}

const connectPermission = PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT;
const modernAndroid = () => Platform.OS === "android" && Number(Platform.Version) >= 31;

export async function askBluetooth() {
  return (
    !modernAndroid() ||
    (await PermissionsAndroid.request(connectPermission)) === PermissionsAndroid.RESULTS.GRANTED
  );
}

export async function discoverPrinters() {
  if (!(await askBluetooth())) throw new Error("cabin.bluetoothPermission");
  const permission = modernAndroid()
    ? PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN
    : PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
  if ((await PermissionsAndroid.request(permission)) !== PermissionsAndroid.RESULTS.GRANTED)
    throw new Error("cabin.bluetoothPermission");
  const paired = await Bluetooth.getBondedDevices();
  const nearby = await Bluetooth.startDiscovery();
  return [
    ...new Map(
      [...nearby, ...paired].map((item) => [
        item.address,
        {
          address: item.address,
          name: item.name || item.address,
          bonded: paired.some((p) => p.address === item.address),
        },
      ]),
    ).values(),
  ];
}

export const stopDiscovery = () => Bluetooth.cancelDiscovery();
export const pairPrinter = (address: string) => Bluetooth.pairDevice(address);
export const bluetoothSettings = () => Linking.sendIntent("android.settings.BLUETOOTH_SETTINGS");
export const bluetoothEvents = (listener: () => void) => {
  const off = Bluetooth.onDeviceDisconnected(listener);
  const disabled = Bluetooth.onBluetoothDisabled(listener);
  return () => {
    off.remove();
    disabled.remove();
  };
};
const allowedBluetooth = () =>
  !modernAndroid() ? Promise.resolve(true) : PermissionsAndroid.check(connectPermission);

export const printerPort: PrinterPort = {
  async paired() {
    if (!(await allowedBluetooth())) return [];
    return (await Bluetooth.getBondedDevices()).map(({ address, name: deviceName }) => ({
      address,
      name: deviceName || address,
    }));
  },
  async connect(address) {
    if (!(await allowedBluetooth()) || !(await Bluetooth.isBluetoothEnabled())) return false;
    await Bluetooth.connectToDevice(address);
    return Bluetooth.isDeviceConnected(address);
  },
  async connected(address) {
    return (await allowedBluetooth()) && Bluetooth.isDeviceConnected(address);
  },
  async write(address, bytes) {
    const body = btoa(String.fromCharCode(...bytes));
    if (!(await Bluetooth.writeToDevice(address, body, "base64"))) throw new Error("Printer write failed");
  },
};

/** Keep record and wipe operations responsive when a network disappears mid-request. */
export const nativeFetch: typeof fetch = async (url, options) => {
  const abort = new AbortController();
  const external = options?.signal;
  const propagate = () => abort.abort();
  if (external?.aborted) abort.abort();
  external?.addEventListener("abort", propagate);
  const timer = setTimeout(() => abort.abort(), 20_000);
  try {
    return await fetch(url instanceof URL ? url.toString() : url, { ...options, signal: abort.signal });
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", propagate);
  }
};

export async function shareCustomerPdf(device: string, name: string, bytes: ArrayBuffer) {
  const root = folder(device);
  root.create({ intermediates: true, idempotent: true });
  const file = new File(root, name === "statement" ? "customer-statement.pdf" : "customer-trips.pdf");
  file.create({ overwrite: true });
  file.write(new Uint8Array(bytes));
  await shareAsync(file.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
}
