import type { ConfigContext, ExpoConfig } from "expo/config";

// The app ships for Android only. The design preview build (PREVIEW=1) also enables web.
export default ({ config }: ConfigContext): ExpoConfig =>
  ({
    ...config,
    platforms: process.env.PREVIEW ? [...(config.platforms ?? []), "web"] : config.platforms,
  }) as ExpoConfig;
