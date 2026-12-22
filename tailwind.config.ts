import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Sizes come from --control in src/index.css: 32 px with a mouse, 44 px on phones and touch.
      spacing: { control: "var(--control)", "control-sm": "var(--control-sm)" },
      fontSize: { control: ["var(--control-text)", "1.25rem"], entry: ["var(--entry-text)", "1.5rem"] },
      colors: {
        tone: Object.fromEntries(["slate", "red", "orange", "amber", "green", "emerald", "sky", "blue", "indigo", "violet"]
          .map(name => [name, `hsl(var(--tone-${name}))`])),
        step: Object.fromEntries(["done", "in-progress", "check", "stuck", "asked"].map(name => [name, `hsl(var(--step-${name}))`])),
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        field: "hsl(var(--field))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        // Drawn over photos and video, so they stay the same in both themes.
        media: { mark: "#fbbf24", panel: "#18181b" },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [animate],
} satisfies Config;
