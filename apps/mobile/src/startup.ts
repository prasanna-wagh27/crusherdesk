// Expo installs its UTF-8 decoder lazily. Initialize it before loading the app.
import "expo";
import { getRandomValues } from "expo-crypto";

const NativeDecoder = globalThis.TextDecoder;
try {
  new NativeDecoder("latin1");
} catch (error) {
  if (!(error instanceof RangeError)) throw error;
  // WHATWG maps Latin-1 labels to Windows-1252. Only 0x80–0x9f differ.
  const c1 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
  globalThis.TextDecoder = class extends NativeDecoder {
    private readonly latin: boolean;

    constructor(label = "utf-8", options?: TextDecoderOptions) {
      const latin = /^(latin1|iso-8859-1|windows-1252)$/i.test(label.trim());
      super(latin ? "utf-8" : label, options);
      this.latin = latin;
    }

    override get encoding() {
      return this.latin ? "windows-1252" : super.encoding;
    }

    override decode(input?: AllowSharedBufferSource, options?: TextDecodeOptions) {
      if (!this.latin) return super.decode(input, options);
      if (!input) return "";
      const bytes = ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(input);
      let result = "";
      for (const byte of bytes) {
        result += byte >= 128 && byte < 160 ? c1[byte - 128] : String.fromCharCode(byte);
      }
      return result;
    }
  };
}

if (typeof globalThis.crypto?.getRandomValues !== "function") {
  if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: {} });
  Object.defineProperty(globalThis.crypto, "getRandomValues", { value: getRandomValues });
}
