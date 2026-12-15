import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import assert from "node:assert/strict";
import { sections } from "./navigation.mjs";
import * as jp from "./ja.mjs";
const cli = (...args) => execFileSync("bun", ["../src/cli.ts", ...args], { encoding: "utf8" });
const catalog = cli("help", "--json");
const { commands } = JSON.parse(catalog);
const origin = "https://hajimism.github.io/tugtest/";
const content = "src/content/docs/";
function write(path, body) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}
rmSync(content, { recursive: true, force: true });
rmSync("static", { recursive: true, force: true });
const asset = (path, body) => write("static/" + path, body);
asset("reference/cli.json", catalog);
asset("agent-guide.md", cli("guide"));
const code = (s) => "\x60" + s + "\x60";
for (const prefix of ["", "ja/"]) {
  const t = (en, ja) => (prefix ? ja : en);
  function reference(name, c) {
    const workflows = {
      capture: "workflows/fix-a-bug",
      guard: "workflows/ci",
      find: "workflows/review",
      audit: "workflows/review",
      check: "guides/ledger",
      prove: "guides/ledger",
      ask: "workflows/intent",
      decide: "workflows/intent",
      help: "workflows/setup",
      guide: "workflows/setup",
    };
    const guide = workflows[name];
    const title = source(guide).split("\n")[0].slice(2);
    const rows = c.options.map((o) => {
      const description = t(o.description, jp.options[name + "." + o.name] ?? jp.options[o.name]);
      assert.ok(description, name + " " + o.name);
      return (
        "| " + code(o.flag.replaceAll("|", "\\|")) + " | " + description.replaceAll("|", "\\|") + " |"
      );
    });
    const exits = Object.entries(c.exitCodes).map(([id, label]) => {
      const value = t(label, jp.exits[name][id] ?? (id === "2" ? "使い方の誤り" : null));
      assert.ok(value, name + " exit " + id);
      return "- " + code(id) + " " + value;
    });
    assert.ok(jp.commands[name], name);
    return [
      "# tug " + name,
      t(c.summary, jp.commands[name]),
      "~~~sh\n" + c.usage + "\n~~~",
      "[" +
        title +
        "](/tugtest/" +
        prefix +
        guide +
        "/) · [" +
        t("All commands", "全コマンド") +
        "](/tugtest/" +
        prefix +
        "reference/commands/)",
      "## " + t("Options", "オプション"),
      ["| " + t("Flag | Purpose", "フラグ | 用途") + " |", "|---|---|", ...rows].join("\n"),
      "## " + t("Examples", "使用例"),
      "~~~sh\n" + c.examples.join("\n") + "\n~~~",
      "## " + t("Exit codes", "終了コード"),
      exits.join("\n"),
      "## JSON v1",
      c.jsonKeys.map(code).join(", "),
      "[" + t("Read JSON results", "JSON の読み方") + "](/tugtest/" + prefix + "reference/json/)",
    ].join("\n\n");
  }
  let index =
    "# tugtest\n\n" +
    t(
      "Check installed flags with `tug help --json`. Preview before saving.",
      "手元の仕様は `tug help --json` で確認。保存前にプレビューを確認してください。",
    ) +
    "\n\n- [CLI JSON](" +
    origin +
    "reference/cli.json)\n- [Agent guide](" +
    origin +
    "agent-guide.md)\n";
  function page(path, body) {
    const [heading, ...lines] = body.trim().split("\n");
    assert.ok(heading.startsWith("# "), path);
    const title = heading.slice(2);
    const slug = prefix + (path === "index" ? "" : path + "/");
    const link = origin + slug + "index.md";
    index += "- [" + title + "](" + link + ")\n";
    asset(
      slug + "index.md",
      body
        .replaceAll("](/tugtest/", "](" + origin)
        .replace(/\]\((https:\/\/hajimism\.github\.io\/tugtest\/[^)]*\/)\)/g, "]($1index.md)") + "\n",
    );
    write(
      content + prefix + path + ".md",
      [
        "---",
        "title: " + JSON.stringify(title),
        ...(path === "index" ? ["template: splash", "hero: {}"] : []),
        "---",
        ...lines,
        "",
        "[Markdown](/tugtest/" + slug + "index.md) · [llms.txt](/tugtest/" + prefix + "llms.txt)",
        "",
      ].join("\n"),
    );
  }
  const source = (path) => readFileSync("pages/" + prefix + path + ".md", "utf8");
  page("index", source("index"));
  for (const [en, ja, dir, names] of sections) {
    index += "\n## " + t(en, ja) + "\n\n";
    for (const name of names) {
      const path = dir + "/" + name;
      page(path, dir === "reference" && commands[name] ? reference(name, commands[name]) : source(path));
    }
  }
  asset(prefix + "llms.txt", index);
}
for (const name of Object.keys(commands))
  assert.ok(sections.find((s) => s[2] === "reference")[3].includes(name), name);
write("static/mark.svg", readFileSync("src/mark.svg"));
