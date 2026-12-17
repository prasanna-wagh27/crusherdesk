import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import { AppState, Linking, Modal } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { withUniwind } from "uniwind";
import { CabinButton, CabinText, type T } from "../components/cabin.tsx";
import { cameraStep } from "../core/cabin-ui.ts";
import { preservePhoto } from "./platform.android.ts";

const CameraFrame = withUniwind(SafeAreaView);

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
  const [permission, request, refresh] = useCameraPermissions();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const step = cameraStep(permission);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  // Coming back from the app's settings page: read the permission again so the camera opens.
  useEffect(() => {
    const listener = AppState.addEventListener("change", (status) => {
      if (status === "active") void refresh().catch(() => undefined);
    });
    return () => listener.remove();
  }, [refresh]);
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
      <CameraFrame className="flex-1 gap-2 bg-background p-2">
        {step === "camera" ? (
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
        ) : step === "settings" ? (
          <>
            <CabinText accessibilityRole="alert">{t("cabin.cameraBlocked")}</CabinText>
            <CabinButton
              title={t("cabin.openSettings")}
              tone="primary"
              onPress={() => {
                void Linking.openSettings().catch(() => setError(true));
              }}
            />
          </>
        ) : (
          step === "ask" && (
            <CabinButton
              title={t("cabin.allowCamera")}
              onPress={() => {
                void request().catch(() => setError(true));
              }}
            />
          )
        )}
        {error && <CabinText>{t("cabin.cameraPermission")}</CabinText>}
        {step === "camera" && mode === "photo" && (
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
      </CameraFrame>
    </Modal>
  );
}
