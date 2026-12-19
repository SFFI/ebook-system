import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        paper: {
          50: "#fbf8f1",
          100: "#f5efe0",
          200: "#eae0c8",
          800: "#3b3225",
          900: "#241e16",
        },
      },
      fontFamily: {
        serif: [
          "Georgia",
          "Cambria",
          '"Noto Serif SC"',
          '"Songti SC"',
          "SimSun",
          "serif",
        ],
        sans: [
          '"Inter"',
          '"PingFang SC"',
          '"Microsoft YaHei"',
          "system-ui",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};

export default config;
