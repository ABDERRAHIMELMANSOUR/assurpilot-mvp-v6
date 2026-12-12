/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        // Deep navy used for the sidebar and the auth screen.
        navy: {
          950: "#0B132B",
          900: "#0D1B2A",
          800: "#1B263B",
          700: "#243447",
        },
        // Brand accent — a calm green (Brevo-like), used sparingly: active menu
        // item, focus rings, links, progress bars. Primary buttons use `ink`.
        brand: {
          DEFAULT: "#0B996E",
          50: "#EEF8F3",
          100: "#D6F1E3",
          200: "#ABE2C6",
          300: "#73CB9F",
          400: "#33B07A",
          500: "#0B996E",
          600: "#09805C",
          700: "#086A4D",
          800: "#07523D",
          900: "#053D2E",
        },
        // Near-black for primary buttons and strong text.
        ink: {
          DEFAULT: "#1F2328",
          700: "#3A3F45",
        },
      },
      boxShadow: {
        // Flat surfaces: a hairline of depth at most.
        soft: "0 1px 2px 0 rgb(16 24 40 / 0.03)",
        lift: "0 4px 12px -4px rgb(16 24 40 / 0.08)",
        // Modals and popovers.
        overlay: "0 20px 40px -12px rgb(16 24 40 / 0.18), 0 0 0 1px rgb(16 24 40 / 0.06)",
        // Kept for compatibility; now a plain subtle shadow (no glow).
        glow: "0 1px 2px 0 rgb(16 24 40 / 0.06)",
      },
      borderRadius: {
        xl2: "0.75rem",
      },
      fontFamily: {
        sans: ["Inter", "InterVariable", "-apple-system", "Segoe UI", "system-ui", "sans-serif"],
      },
      keyframes: {
        "fade-rise": {
          "0%": { opacity: "0", transform: "translateY(4px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "fade-rise": "fade-rise 0.25s ease-out both",
      },
    },
  },
  plugins: [],
};
