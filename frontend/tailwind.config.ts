import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          50: "#f7f7f5",
          100: "#ecece8",
          200: "#d8d8d1",
          300: "#b8b8ae",
          400: "#8f8f84",
          500: "#6f6f65",
          600: "#57574f",
          700: "#464640",
          800: "#2f2f2b",
          900: "#1c1c19",
          950: "#121210",
        },
        accent: {
          DEFAULT: "#1f6b4a",
          soft: "#e8f3ed",
          hover: "#185538",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "ui-serif", "Georgia", "serif"],
      },
      boxShadow: {
        composer: "0 0 0 1px rgba(28,28,25,0.08), 0 8px 30px rgba(28,28,25,0.08)",
      },
    },
  },
  plugins: [],
};
export default config;
