import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";
import plugin from "tailwindcss/plugin";

export default {
  darkMode: ["class"],
  // A finger does not hover: without this a tapped button stays grey until the next tap.
  future: { hoverOnlyWhenSupported: true },
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Sizes come from src/index.css. Fields and rows: 32 px with a mouse, 44 px on phones and touch.
      // Buttons are drawn at 28 and 36 px; Button adds a 44 px touch area around them.
      spacing: { control: "var(--control)", "control-sm": "var(--control-sm)", button: "var(--button)", "button-sm": "var(--button-sm)" },
      fontSize: { control: ["var(--control-text)", "1.25rem"], entry: ["var(--entry-text)", "1.5rem"] },
      colors: {
        tone: Object.fromEntries(["slate", "red", "orange", "amber", "green", "emerald", "sky", "blue", "indigo", "violet"]
          .map(name => [name, `hsl(var(--tone-${name}))`])),
        step: Object.fromEntries(["done", "in-progress", "check", "stuck", "asked"].map(name => [name, `hsl(var(--step-${name}))`])),
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        // Names the ReUI parts use for the same two colours.
        accent: { DEFAULT: "hsl(var(--muted))", foreground: "hsl(var(--foreground))" },
        popover: { DEFAULT: "hsl(var(--background))", foreground: "hsl(var(--foreground))" },
        // Drawn over photos and video, so they stay the same in both themes.
        media: { mark: "#fbbf24", panel: "#18181b" },
      },
      borderRadius: {
        button: "1.125rem",
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [animate,
    // The same test as the compact sizes in src/index.css and COMPUTER in src/lib/use-media-query.ts: a wide window and a mouse.
    // `finger:` is every other screen.
    plugin(({ addVariant }) => {
      addVariant("computer", "@media (min-width: 768px) and (pointer: fine)");
      addVariant("finger", "@media not all and (min-width: 768px) and (pointer: fine)");
      // A photo that fills its window: on a phone always, elsewhere inside `data-room`.
      addVariant("room", ["@media not all and (min-width: 640px)", "[data-room] &"]);
    })],
} satisfies Config;
