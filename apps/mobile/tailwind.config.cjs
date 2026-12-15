module.exports = {
  content: ["./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        background: "#FFFFFF",
        card: "#FFFFFF",
        border: "#EBEBEB",
        foreground: "#161616",
        secondary: "#6F6F6F",
        primary: "#F76B15",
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
