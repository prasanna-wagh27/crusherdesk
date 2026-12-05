module.exports = {
  content: ["./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        background: "#F1F5F9",
        card: "#FFFFFF",
        border: "#CBD5E1",
        foreground: "#0F172A",
        secondary: "#334155",
        primary: "#CC4E00",
        success: "#166534",
        destructive: "#991B1B",
        warning: "#92400E",
      },
    },
  },
};
