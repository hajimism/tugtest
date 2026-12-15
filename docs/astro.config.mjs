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
      expressiveCode: {
        defaultProps: { wrap: true, frame: "none" },
        styleOverrides: { borderRadius: "0.6rem", codeFontSize: "0.93rem", codeLineHeight: "1.7" },
      },
      customCss: ["./src/theme.css"],
      components: {
        Hero: "./src/Hero.astro",
        PageTitle: "./src/PageTitle.astro",
        SiteTitle: "./src/SiteTitle.astro",
      },
      sidebar: sections.map(([label, ja, dir, items]) => ({
        label,
        translations: { ja },
        collapsed: ["reference", "concepts", "evidence"].includes(dir),
        items: items.map((name) => ({ slug: dir + "/" + name })),
      })),
    }),
  ],
});
