import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import { Modal } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CabinButton, CabinText, type T } from "../components/cabin.tsx";
import { preservePhoto } from "./platform.android.ts";

export function CabinCamera({
  t,
  mode,
  device,
  close,
  result,
}: {
  t: T;
  mode: "qr" | "photo";
  device: string;
  close: () => void;
  result: (data: string) => void;
}) {
  const camera = useRef<CameraView>(null);
  const used = useRef(false);
  const open = useRef(true);
  const [permission, request] = useCameraPermissions();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const dismiss = () => {
    open.current = false;
    close();
  };
  function finish(value: string) {
    if (!open.current) return;
    result(value);
    dismiss();
  }
  return (
    <Modal visible onRequestClose={dismiss}>
      <SafeAreaView className="flex-1 gap-2 bg-background p-2">
        {permission?.granted ? (
          <CameraView
            ref={camera}
            style={{ flex: 1 }}
            facing="back"
            onCameraReady={() => setReady(true)}
            onMountError={() => setError(true)}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={
              mode === "qr"
                ? ({ data }) => {
                    if (used.current || !data) return;
                    used.current = true;
                    finish(data);
                  }
                : undefined
            }
          />
        ) : (
          <CabinButton
            title={t("cabin.allowCamera")}
            onPress={() => {
              void request().catch(() => setError(true));
            }}
          />
        )}
        {error && <CabinText>{t("cabin.cameraPermission")}</CabinText>}
        {permission?.granted && mode === "photo" && (
          <CabinButton
            title={t("trip.addPhoto")}
            tone="primary"
            disabled={!ready}
            onPress={() => {
              if (used.current) return;
              used.current = true;
              void camera.current
                ?.takePictureAsync({ quality: 0.85 })
                .then((shot) => {
                  if (!shot) throw new Error("Camera returned no photo");
                  const path = preservePhoto(device, shot, () => open.current);
                  if (path) finish(path);
                })
                .catch(() => {
                  used.current = false;
                  setError(true);
                });
            }}
          />
        )}
        <CabinButton title={t("common.close")} onPress={dismiss} />
      </SafeAreaView>
    </Modal>
  );
}
