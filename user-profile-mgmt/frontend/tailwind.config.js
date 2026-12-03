/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        primary: {
          50: "#fff6e9",
          100: "#ffebcf",
          200: "#ffdaa3",
          300: "#ffc65b",
          400: "#ff9b32",
          500: "#e98419",
          600: "#b75b00",
          700: "#914800",
          800: "#723b0b",
          900: "#523016",
          950: "#342610",
        },
      },
      fontFamily: {
        sans: ["Roboto", "Arial", "sans-serif"],
      },
    },
  },
  plugins: [],
};
