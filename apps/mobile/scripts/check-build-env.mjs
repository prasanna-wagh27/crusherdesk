const origin = process.env.EXPO_PUBLIC_API_URL;
const url = URL.canParse(origin ?? "") ? new URL(origin) : null;

if (url?.protocol !== "https:" || origin !== url.origin) {
  console.error("Set EXPO_PUBLIC_API_URL to the public HTTPS origin, with no path or trailing slash.");
  process.exitCode = 1;
}
