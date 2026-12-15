import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import { sections } from "./scripts/navigation.mjs";
export default defineConfig({
  publicDir: "./static",
  site: "https://hajimism.github.io",
  base: "/tugtest",
  integrations: [
    starlight({
      title: "tugtest",
      favicon: "/mark.svg",
      logo: { src: "./src/mark.svg" },
      locales: { root: { lang: "en", label: "English" }, ja: { lang: "ja", label: "日本語" } },
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/hajimism/tugtest" }],
      customCss: ["./src/theme.css"],
      components: { Hero: "./src/Hero.astro" },
      sidebar: sections.map(([label, ja, dir, items]) => ({
        label,
        translations: { ja },
        collapsed: dir === "reference",
        items: items.map((name) => ({ slug: dir + "/" + name })),
      })),
    }),
  ],
});
