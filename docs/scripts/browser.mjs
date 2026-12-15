import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.argv[2] ?? "http://127.0.0.1:4359/tugtest/";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (res) => {
    if (res.status() >= 400) errors.push(res.url());
  });
  for (const [prefix, query] of [
    ["", "shipping"],
    ["ja/", "回帰"],
  ]) {
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      await page.goto(base + prefix);
      await page.locator("starlight-lang-select select:visible").first().waitFor();
      for (const [input, state] of [
        [101, "survived"],
        [100, "detected"],
      ]) {
        await page.locator('[data-value="' + input + '"]').click();
        assert.match(await page.locator("#outcome").innerText(), new RegExp(state));
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await page.locator("site-search button").first().click();
    await page.locator("dialog input").fill(query);
    const result = page.locator("dialog a[href]").first();
    await result.waitFor();
    const path = new URL(await result.getAttribute("href"), base).pathname;
    assert.equal(path.startsWith("/tugtest/ja/"), !!prefix, path);
    await page.goto(base + prefix + "workflows/fix-a-bug/");
    await page.locator("[data-copy-page]").click();
    await page.waitForFunction(() => {
      const link = document.querySelector("[data-copy-page]");
      return link.textContent.includes(link.dataset.done);
    });
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(copied.startsWith("# "));
    assert.ok(copied.includes("tug capture --fix HEAD --auto --json"));
    assert.ok(copied.includes(prefix ? "バグ修正" : "Verify a bug fix"));
    const other = "/tugtest/" + (prefix ? "" : "ja/") + "workflows/fix-a-bug/";
    await page.locator("starlight-lang-select select:visible").first().selectOption(other);
    await page.waitForURL(new URL(other, base).href);
    assert.equal(await page.locator("html").getAttribute("lang"), prefix ? "en" : "ja");
    console.log(query, path, other);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
