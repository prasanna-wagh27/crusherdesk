import { LocalDatabase } from "@crusherdesk/local-db";
import { newId } from "@crusherdesk/shared";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { getRandomBytes } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { getPendingResultAsync, launchCameraAsync, requestCameraPermissionsAsync } from "expo-image-picker";
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from "expo-network";
import * as SecureStore from "expo-secure-store";
import { shareAsync } from "expo-sharing";
import { defaultDatabaseDirectory, deleteDatabaseAsync, openDatabaseSync } from "expo-sqlite";
import { Linking, type Permission, PermissionsAndroid, Platform } from "react-native";
import Bluetooth from "react-native-bluetooth-classic";
import { type CapturePurpose, type CaptureTarget, routeRecovered } from "../core/capture.ts";
import type { Files } from "../core/engine.ts";
import { PRINTER_CONNECT_MS, PRINTER_WRITE_MS, type PrinterPort, within } from "../core/printer.ts";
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
    // expo-sqlite gives a bare path; expo-file-system needs a file:// URI or it throws "URI is not absolute".
    if (new File(`file://${defaultDatabaseDirectory}`, name(device)).exists)
      await deleteDatabaseAsync(name(device));
  },
};

export const vault: Vault = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, data) => SecureStore.setItemAsync(key, data),
  remove: (key) => SecureStore.deleteItemAsync(key),
  salt: () => bytesToHex(getRandomBytes(16)),
  async hash(pin, salt, rounds) {
    return bytesToHex(await pbkdf2Async(sha256, pin, salt, { c: rounds, dkLen: 32 }));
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

const captureNote = (device: string) => new File(folder(device), "capture.json");

export async function takePhoto(device: string, active: () => boolean, target?: CaptureTarget) {
  if (!(await requestCameraPermissionsAsync()).granted) throw new Error("cabin.cameraPermission");
  const note = captureNote(device);
  if (target) {
    folder(device).create({ intermediates: true, idempotent: true });
    note.write(JSON.stringify({ ...target, at: Date.now() }));
  }
  try {
    // quality 1 skips the picker's own re-encode; compress() is the only one.
    const capture = await launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
    if (capture.canceled) return undefined;
    const shot = capture.assets[0]!;
    return preservePhoto(device, shot, active);
  } finally {
    if (note.exists) note.delete();
  }
}

/**
 * A photo whose app was closed by Android while the camera was open (common on 2–3 GB phones). It is
 * handed back with the field it was taken for, and only when that matches the trip on screen.
 */
export async function pendingPhoto(
  device: string,
  active: () => boolean,
  expect: Omit<CaptureTarget, "purpose">,
): Promise<{ photo: string; purpose: CapturePurpose } | undefined> {
  const note = captureNote(device);
  const raw = note.exists ? note.textSync() : null;
  if (note.exists) note.delete();
  const pending = await getPendingResultAsync();
  if (!pending || !("assets" in pending) || pending.canceled || !pending.assets[0]) return undefined;
  const purpose = routeRecovered(raw, expect);
  const photo = preservePhoto(device, pending.assets[0], () => active() && purpose !== undefined);
  return photo && purpose ? { photo, purpose } : undefined;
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

/** "Don't ask again" can only be undone in the app's settings page, so it gets its own message. */
async function ask(permission: Permission) {
  const result = await PermissionsAndroid.request(permission);
  if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) throw new Error("cabin.bluetoothBlocked");
  if (result !== PermissionsAndroid.RESULTS.GRANTED) throw new Error("cabin.bluetoothPermission");
}

/** Asks Android to turn Bluetooth on; false when the operator says no. */
export const bluetoothOn = async () =>
  (await Bluetooth.isBluetoothEnabled()) || (await Bluetooth.requestBluetoothEnabled().catch(() => false));

/** Android 11 and older find no printers by scanning while Location is off. */
export const scanNeedsLocation = () => !modernAndroid();

/** Discovery only settles on ACTION_DISCOVERY_FINISHED, which never comes if the app pauses mid-scan. */
const DISCOVERY_MS = 15_000;

export async function discoverPrinters() {
  if (modernAndroid()) await ask(connectPermission);
  await ask(
    modernAndroid()
      ? PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN
      : PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
  );
  if (!(await bluetoothOn())) throw new Error("cabin.bluetoothOff");
  const paired = await Bluetooth.getBondedDevices();
  const nearby = await within(
    DISCOVERY_MS,
    Bluetooth.startDiscovery(),
    () => void stopDiscovery().catch(() => undefined),
  ).catch(() => []);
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

const dropPrinter = (address: string) => () =>
  void Bluetooth.disconnectFromDevice(address).catch(() => undefined);

/**
 * RNBC writes block the shared native-modules thread. A write that outlived its timeout is still on that
 * thread, so the next connect or write would queue behind it: refuse until it settles (pill stays red).
 */
let stalled: Promise<unknown> | undefined;
const settle = (work: Promise<unknown>) => {
  stalled = work;
  void work
    .catch(() => undefined)
    .finally(() => {
      if (stalled === work) stalled = undefined;
    });
};

export const printerPort: PrinterPort = {
  async paired() {
    if (!(await allowedBluetooth())) return [];
    return (await Bluetooth.getBondedDevices()).map(({ address, name: deviceName }) => ({
      address,
      name: deviceName || address,
    }));
  },
  async connect(address) {
    if (stalled || !(await allowedBluetooth()) || !(await Bluetooth.isBluetoothEnabled())) return false;
    await within(PRINTER_CONNECT_MS, Bluetooth.connectToDevice(address), dropPrinter(address));
    return Bluetooth.isDeviceConnected(address);
  },
  async connected(address) {
    return (await allowedBluetooth()) && Bluetooth.isDeviceConnected(address);
  },
  async write(address, bytes) {
    if (stalled) throw new Error("Printer still busy");
    const body = btoa(String.fromCharCode(...bytes));
    const job = Bluetooth.writeToDevice(address, body, "base64");
    const written = await within(PRINTER_WRITE_MS, job, () => {
      settle(job);
      dropPrinter(address)();
    });
    if (!written) throw new Error("Printer write failed");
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
