import type { ImagePixels, SlipLayout, SlipRow } from "@crusherdesk/print";
import { File } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { captureRef, releaseCapture } from "react-native-view-shot";
import type { SlipCapture } from "../core/printer.ts";

interface Job {
  id: number;
  timer: ReturnType<typeof setTimeout>;
  rendering: boolean;
  layout: SlipLayout;
  resolve: (pixels: ImagePixels) => void;
  reject: (reason: unknown) => void;
}

export function useSlipCapture() {
  const [job, setJob] = useState<Job | null>(null);
  const pending = useRef<Job | null>(null);
  const target = useRef<View>(null);
  const sequence = useRef(0);

  const capture: SlipCapture = useCallback(
    (layout) =>
      new Promise((resolve, reject) => {
        if (pending.current) {
          reject(new Error("Capture already pending"));
          return;
        }
        const next = {
          id: ++sequence.current,
          layout,
          resolve,
          reject,
          rendering: false,
          timer: setTimeout(() => {
            if (pending.current !== next) return;
            pending.current = null;
            setJob(null);
            reject(new Error("Printer bitmap took too long"));
          }, 8000),
        };
        pending.current = next;
        setJob(next);
      }),
    [],
  );

  useEffect(
    () => () => {
      if (pending.current) {
        clearTimeout(pending.current.timer);
        pending.current.reject(new Error("Capture cancelled"));
      }
      pending.current = null;
    },
    [],
  );

  async function onLayout(height: number, current: Job) {
    if (pending.current !== current || current.rendering || !target.current || height <= 0) return;
    current.rendering = true;
    const width = current.layout.width;
    let path: string | undefined;
    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (pending.current !== current) return;
      path = await captureRef(target, { width, height: Math.ceil(height), format: "png", result: "tmpfile" });
      if (pending.current !== current) return;
      const { decode } = await import("fast-png");
      const image = decode(await new File(path).bytes());
      if (image.width !== width || image.depth !== 8 || ![3, 4].includes(image.channels))
        throw new Error("Invalid print raster");
      const data = new Uint8Array(image.width * image.height * 4);
      for (let i = 0; i < image.width * image.height; i++) {
        const from = i * image.channels;
        const to = i * 4;
        data[to] = image.data[from]!;
        data[to + 1] = image.data[from + 1]!;
        data[to + 2] = image.data[from + 2]!;
        data[to + 3] = image.channels === 4 ? image.data[from + 3]! : 255;
      }
      current.resolve({ width, height: image.height, data });
    } catch (error) {
      current.reject(error);
    } finally {
      clearTimeout(current.timer);
      if (path) releaseCapture(path);
      if (pending.current === current) {
        pending.current = null;
        setJob(null);
      }
    }
  }

  // The native view must stay mounted, opaque and outside the visible screen.
  const document = job && (
    <View
      key={job.id}
      ref={target}
      collapsable={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.paper, { width: job.layout.width }]}
      onLayout={(event) => {
        void onLayout(event.nativeEvent.layout.height, job);
      }}
    >
      {job.layout.rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: slip rows keep their order for this one capture.
        <PrintRow key={index} row={row} />
      ))}
    </View>
  );
  return { capture, document };
}

function PrintRow({ row }: { row: SlipRow }) {
  if (row.type === "rule") return <View style={styles.rule} />;
  if (row.type === "qr") {
    const dot = 4;
    const quiet = row.quietModules * dot;
    return (
      <View style={{ padding: quiet, alignSelf: "center" }}>
        {row.modules.map((line, y) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: QR modules are immutable and use coordinates.
          <View key={y} style={styles.qrRow}>
            {line.map((dark, x) => (
              <View
                // biome-ignore lint/suspicious/noArrayIndexKey: QR modules are immutable and use coordinates.
                key={x}
                style={{ width: dot, height: dot, backgroundColor: dark ? "#000000" : "#FFFFFF" }}
              />
            ))}
          </View>
        ))}
      </View>
    );
  }
  const type = [styles.text, row.bold && styles.bold];
  if (row.type === "pair")
    return (
      <View style={styles.pair}>
        <Text style={[type, styles.label]}>{row.label}</Text>
        <Text style={[type, styles.value]}>{row.value}</Text>
      </View>
    );
  return <Text style={[type, { textAlign: row.align }]}>{row.text}</Text>;
}

const styles = StyleSheet.create({
  paper: { position: "absolute", left: -9999, top: 0, padding: 16, backgroundColor: "#FFFFFF" },
  text: { color: "#000000", fontSize: 22, fontFamily: "CabinNoto", includeFontPadding: true },
  bold: { fontFamily: "CabinNotoBold" },
  pair: { flexDirection: "row", justifyContent: "space-between", gap: 6 },
  label: { flexShrink: 1 },
  value: { maxWidth: "53%", textAlign: "right" },
  qrRow: { flexDirection: "row" },
  rule: { borderBottomWidth: 2, borderColor: "#000000", marginVertical: 8 },
});
