import { load } from "cheerio";
import assert from "node:assert/strict";
import { readdirSync, readFileSync as read, existsSync as exists } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
const cli = (...args) => execFileSync("bun", ["../src/cli.ts", ...args], { encoding: "utf8" });
const schema = JSON.parse(cli("help", "--json"));
assert.deepEqual(JSON.parse(read("dist/reference/cli.json")), schema);
assert.equal(read("dist/agent-guide.md", "utf8"), cli("guide"));
for (const prefix of ["", "ja/"]) {
  const index = read("dist/" + prefix + "llms.txt", "utf8");
  for (const route of [
    "",
    "start/quickstart",
    "workflows/fix-a-bug",
    "workflows/review",
    "workflows/strengthen",
    "workflows/ci",
    "workflows/intent",
    "workflows/setup",
    "guides/action",
    "concepts/evidence",
    "reference/commands",
    "reference/json",
    "evidence/results",
    ...Object.keys(schema.commands).map((c) => "reference/" + c),
  ]) {
    const path = prefix + (route ? route + "/" : "");
    assert.ok(index.includes("/tugtest/" + path + "index.md"), path);
    assert.ok(exists("dist/" + path + "index.html"), path);
  }
}
const base = "https://hajimism.github.io/tugtest/";
const all = readdirSync("dist", { recursive: true });
const articles = all.filter((f) => f.endsWith("index.html"));
const languages = JSON.parse(read("dist/pagefind/pagefind-entry.json")).languages;
for (const lang of ["en", "ja"]) assert.equal(languages[lang].page_count, articles.length / 2);
function checkLink(file, href) {
  const url = new URL(href, base + file);
  if (url.origin !== "https://hajimism.github.io") return;
  assert.ok(url.href.startsWith(base), file + " " + href);
  const path = decodeURIComponent(url.pathname.slice("/tugtest/".length));
  const target = join("dist", path, url.pathname.endsWith("/") ? "index.html" : "");
  assert.ok(exists(target), file + " → " + target);
  if (url.hash && target.endsWith(".html")) {
    const fragment = decodeURIComponent(url.hash.slice(1));
    const ids = load(read(target))("[id]")
      .map((_, el) => el.attribs.id)
      .get();
    assert.ok(ids.includes(fragment), file + " → " + href);
  }
}
for (const file of articles) {
  const ja = file.startsWith("ja/");
  const other = ja ? file.slice(3) : "ja/" + file;
  assert.ok(articles.includes(other), other);
  const $ = load(read("dist/" + file));
  assert.equal($("html").attr("lang"), ja ? "ja" : "en");
  assert.equal($("h1").length, 1, file);
  const home = /^(ja\/)?index.html$/.test(file);
  if (!home) {
    assert.equal($("[data-copy-page]").length, 1, file);
    assert.equal($("[data-section]").length, 1, file);
  } else {
    assert.equal($("[data-value]").length, 2, file);
    assert.equal($("main nav a").length, 6, file);
  }
  if (file.endsWith("reference/commands/index.html")) {
    for (const name of Object.keys(schema.commands))
      assert.ok($('main a[href$="/reference/' + name + '/"]').length, name);
  }
  const alt = "/tugtest/" + other.slice(0, -10);
  assert.ok(
    $("starlight-lang-select option")
      .toArray()
      .some((el) => el.attribs.value === alt),
    alt,
  );
  $("a[href],link[href],script[src],img[src]").each((_, el) =>
    checkLink(file, el.attribs.href ?? el.attribs.src),
  );
  const md = file.replace(/html$/, "md");
  assert.ok(read("dist/" + (ja ? "ja/" : "") + "llms.txt", "utf8").includes(base + md), md);
  if (file.endsWith("guides/capture/index.html") || file.endsWith("guides/split/index.html")) {
    const steps = $("main pre")
      .map((_, el) => $(el).text())
      .get();
    assert.ok(steps[0].includes("--json") && !steps[0].includes("--write"), file);
    assert.ok(
      steps.slice(1).some((step) => step.includes("--write")),
      file,
    );
  }
  const command = schema.commands[file.match(/reference\/([^/]+)\//)?.[1]];
  if (command) {
    const flags = $("tbody tr td:first-child")
      .map((_, el) => $(el).text())
      .get();
    assert.deepEqual(
      flags,
      command.options.map((o) => o.flag),
      file,
    );
  }
}
for (const file of all.filter((f) => f.endsWith(".md") || f.endsWith("llms.txt"))) {
  for (const [, href] of read("dist/" + file, "utf8").matchAll(
    /\]\((https:\/\/hajimism.github.io\/[^)]+)\)/g,
  ))
    checkLink(file, href);
}
console.log(
  "Verified " +
    articles.length +
    " articles, language pairs, search indexes, links, CLI flags and agent exports.",
);
