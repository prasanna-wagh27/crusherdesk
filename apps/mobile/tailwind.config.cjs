module.exports = {
  content: ["./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        background: "#F7F7F7",
        card: "#FFFFFF",
        border: "#E4E4E4",
        foreground: "#161616",
        secondary: "#5E5E5E",
        primary: "#EF5F00",
        "primary-soft": "#FFF4E8",
        success: "#218358",
        "success-soft": "#EDFAF3",
        destructive: "#CE2C31",
        "destructive-soft": "#FFF0F0",
        warning: "#8A5A00",
        "warning-soft": "#FFF9E6",
      },
    },
  },
};
