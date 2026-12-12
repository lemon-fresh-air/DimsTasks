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
    await select.waitFor();
  };
  const choose = async value => {
    await select.selectOption(value);
    await page.waitForFunction(value => {
      const el = document.querySelector("#accent-palette-select");
      return !el.disabled && el.value === value &&
        document.documentElement.hasAttribute("data-open-props") === (value === "open-props");
    }, value);
  };
  const sample = () => select.evaluate(el => {
    const css = getComputedStyle(el);
    return {
      identity: [css.color, css.backgroundColor, css.font, css.getPropertyValue("--accent"),
        document.documentElement.dataset.theme,
        document.documentElement.dataset.groupPalette, document.documentElement.dataset.accent],
      radius: css.borderRadius, padding: css.padding, depth: css.getPropertyValue("--op-depth")
    };
  });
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
    assert.equal(await select.inputValue(), "classic");
    assert.equal(await select.locator("option").count(), 4);
    for (const palette of ["classic", "open-color", "tailwind"]) {
      await choose(palette);
      const before = await sample();
      await choose("open-props");
      const after = await sample();
      assert.deepEqual(after.identity, before.identity);
      assert.notEqual(after.radius, before.radius);
      assert.ok(after.depth && !before.depth);
      assert.equal(await select.evaluate(el => el.closest("label").scrollWidth <= el.closest("label").clientWidth), true);
      await choose(palette);
      assert.deepEqual(await sample(), before);
    }
    await openSearch();
    const searchBefore = await searchStyles();
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "hidden" });
    await page.click("#settings-open");
    await choose("open-props");
    await openSearch();
    const searchAfter = await searchStyles();
    assert.deepEqual(searchAfter.panel, searchBefore.panel);
    assert.deepEqual(searchAfter.identity, searchBefore.identity);
    assert.equal(searchAfter.radius, "10px");
    assert.notEqual(searchAfter.radius, searchBefore.radius);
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
    await page.click("#settings-open");
    await choose("tailwind");
    await openSearch();
    assert.deepEqual(await searchStyles(), searchBefore);
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "hidden" });
    await page.click("#settings-open");
    await choose("open-props");
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.waitForSelector('html[data-theme="dark"]');
    assert.equal((await sample()).depth.trim(), "32%");
    const durations = await page.locator(".toast").evaluate(element => getComputedStyle(element).transitionDuration);
    assert.ok(durations.split(",").every(duration => durationInMilliseconds(duration) <= 0.010001), durations);
    await page.reload();
    await page.waitForSelector("html[data-open-props]");
    const saved = await page.evaluate(() => settingsDb.appearance());
    assert.equal(saved.openProps, true);
    assert.equal(saved.accentPalette, "tailwind");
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
    assert.equal(await select.inputValue(), "open-props");
    await choose("classic");
    await page.reload();
    await page.waitForSelector("html[data-appearance-ready]");
    assert.equal(await page.locator("html[data-open-props]").count(), 0);
    assert.deepEqual(errors, []);
    console.log("Open Props OK");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
