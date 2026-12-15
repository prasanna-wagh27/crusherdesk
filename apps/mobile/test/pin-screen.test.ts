import { createElement, useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import { PinScreen } from "../src/screens/access.tsx";

vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  ScrollView: "ScrollView",
  View: "View",
  ActivityIndicator: "ActivityIndicator",
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "SafeAreaView" }));
vi.mock("../src/adapters/platform.android.ts", () => ({ vault: { get: async () => null } }));
vi.mock("../src/components/cabin.tsx", () => ({
  CabinText: "Text",
  CabinButton: "Button",
  BigNumericPad: "Pad",
  palette: {},
}));

function Gate({ setup, save }: { setup: boolean; save: (code: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(true);
  return locked
    ? createElement(PinScreen, {
        t: (key) => key,
        setup,
        busy,
        submit: (code) => {
          setBusy(true);
          void save(code).then(() => setLocked(false));
        },
      })
    : null;
}

afterEach(() => vi.unstubAllGlobals());

it.each([true, false])(
  "keeps the keypad off screen during a pending PIN operation (setup=%s)",
  async (setup) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const pending = Promise.withResolvers<void>();
    const save = vi.fn((_pin: string) => pending.promise);
    let view!: ReactTestRenderer;
    await act(async () => {
      view = create(createElement(Gate, { setup, save }));
    });
    const enter = async () => {
      const pad = view.root.find((node) => !!node.props.onKey);
      await act(async () => {
        for (const key of "0123") pad.props.onKey(key);
      });
      await act(async () => {
        view.root.findByProps({ title: "cabin.confirm" }).props.onPress();
      });
    };
    if (setup) {
      await enter();
      expect(save).not.toHaveBeenCalled();
      expect(view.root.findByProps({ accessibilityRole: "header" }).children).toEqual(["cabin.pinConfirm"]);
    }
    await enter();
    expect(save).toHaveBeenCalledExactlyOnceWith("0123");
    expect(view.root.findAll((node) => !!node.props.onKey)).toHaveLength(0);
    expect(view.root.findByProps({ accessibilityLiveRegion: "polite" }).children).toEqual(["cabin.working"]);
    await act(async () => {
      pending.resolve();
    });
    expect(view.toJSON()).toBeNull();
    await act(async () => {
      view.unmount();
    });
  },
);
