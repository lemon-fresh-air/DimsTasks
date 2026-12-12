const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

function durationInMilliseconds(duration) {
  const value = duration.trim();
  return parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);
}

(async () => {
  const { browser, page, errors } = await openTestApp();
  page.setDefaultTimeout(5000);
  const select = page.locator("#accent-palette-select");
  const settings = async () => {
    await page.click("#main-menu-open");
    await page.click("#settings-open");
    await page.locator("#settings-screen.is-open").waitFor();
  };
  const search = page.locator("#global-search");
  const openSearch = async () => {
    await page.click("#settings-close");
    await page.click("#main-menu [data-open-search]");
    await search.waitFor();
  };
  const searchStyles = () => search.evaluate(dialog => {
    const layer = getComputedStyle(dialog);
    const input = getComputedStyle(dialog.querySelector("input[type=search]"));
    return {
      panel: [layer.borderRadius, layer.boxShadow, layer.backgroundColor, layer.width],
      identity: [input.color, input.backgroundColor, input.font, input.letterSpacing],
      radius: input.borderRadius,
      controlRadius: input.getPropertyValue("--op-radius-control").trim()
    };
  });
  try {
    await settings();
    assert.equal(await select.count(), 0);
    assert.equal(await page.locator("html[data-open-props]").count(), 1);
    await openSearch();
    const { radius } = await searchStyles();
    assert.equal(radius, "10px");
    const input = search.locator("#global-search-input");
    const clear = search.locator("#global-search-clear");
    await input.fill("Довгий пошуковий запит ".repeat(8).trim());
    const field = await input.boundingBox();
    const button = await clear.boundingBox();
    assert.ok(button.width >= 44 && button.height >= 44);
    assert.ok(Math.abs(field.y - button.y) < 1);
    assert.ok(Math.abs(field.x + field.width - button.x - button.width) < 1);
    await clear.click();
    assert.equal(await input.inputValue(), "");
    assert.ok(await input.evaluate(element => element === document.activeElement));
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "hidden" });
    await page.evaluate(() => updateAppearanceSettings({ accentPalette: "tailwind", openProps: false }));
    const theme = () => page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return ["--bg", "--text"].map(token => style.getPropertyValue(token).trim());
    });
    assert.deepEqual(await theme(), ["#f6f5f3", "#111111"]);
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.waitForSelector('html[data-theme="dark"]');
    assert.deepEqual(await theme(), ["#1c1b1b", "#eaeaec"]);
    const durations = await page.locator(".toast").evaluate(element => getComputedStyle(element).transitionDuration);
    assert.ok(durations.split(",").every(duration => durationInMilliseconds(duration) <= 0.010001), durations);
    await page.reload();
    await page.waitForSelector("html[data-open-props]");
    await page.waitForSelector("html[data-appearance-ready]");
    assert.deepEqual(await theme(), ["#1C1917", "#EDEDEC"]);
    assert.equal(await page.evaluate(async () => (await appDb.get("settings", "appearance")).openProps), false);
    for (let i = 0; i < 9; i++) {
      await page.click("#add-task-btn");
      await page.fill("#quick-task-title", i ? "Завдання " + i : "ДовгаНазва".repeat(10));
      await page.click("#quick-task-form button[type=submit]");
      await page.locator("#quick-task-backdrop").waitFor({ state: "hidden" });
    }
    await page.getByText("Завдання 8", { exact: true }).first().waitFor();
    assert.ok(await page.locator(".task-card:visible").count() >= 9);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll(".task-card")].every(card => card.scrollWidth <= card.clientWidth &&
        card.querySelector(".toggle").getBoundingClientRect().right <= card.querySelector(".task-open").getBoundingClientRect().left)));
    await settings();
    assert.equal(await select.count(), 0);
    assert.deepEqual(errors, []);
    console.log("Open Props OK");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
