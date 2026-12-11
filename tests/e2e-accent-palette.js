const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  const classic = "rgb(58, 123, 213)";
  const openColor = "rgb(51, 154, 240)";
  try {
    await page.evaluate(async () => {
      await listDb.put(createList({ id: "palette-list", title: "Список палітри" }));
      await taskDb.put(createTask({ id: "palette-task", title: "Завдання палітри",
        listId: "palette-list", dueDate: localDateValue() }));
      await refresh();
      openList("palette-list");
    });
    const storedColor = () => page.evaluate(async () => (await appDb.get("lists", "palette-list")).customFields.accentColor);
    const blue = page.locator('#list-color-options input[value="#3A7BD5"]');
    await page.click("#list-editor-open");
    await blue.check();
    await page.keyboard.press("Escape");
    await page.locator("#list-editor").waitFor({ state: "hidden" });
    assert.equal(await storedColor(), undefined);
    await page.click("#list-editor-open");
    await blue.check();
    await page.click("#list-editor-save");
    await page.locator("#list-editor").waitFor({ state: "hidden" });
    assert.equal(await storedColor(), "#3A7BD5");

    await page.click("#nav-today");
    await page.locator('[data-id="palette-task"] .task-open').waitFor();
    await page.evaluate(() => selectTask("palette-task"));
    await page.click("#group-selected");
    await page.locator('#today-group-dialog [data-color="#3A7BD5"]').click();
    const group = page.locator(".today-group");
    await group.waitFor();
    assert.equal(await group.evaluate(el => getComputedStyle(el).borderLeftColor), classic);

    async function openSettings() {
      await page.click("#main-menu-open");
      await page.click("#settings-open");
      await page.locator("#settings-screen.is-open").waitFor();
    }
    const palette = page.locator("#accent-palette-select");
    await openSettings();
    assert.equal(await palette.inputValue(), "classic");
    await palette.selectOption("open-color");
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--accent-color-3A7BD5") === "#339AF0");
    assert.equal(await group.evaluate(el => getComputedStyle(el).borderLeftColor), openColor);
    await page.reload({ waitUntil: "networkidle" });
    await page.click("#nav-today");
    await group.waitFor();
    assert.equal(await group.evaluate(el => getComputedStyle(el).borderLeftColor), openColor);
    await page.click("#main-menu-open");
    const dot = page.locator('#main-menu [data-list-id="palette-list"] .list-color-dot');
    assert.deepEqual(await dot.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.width, style.height];
    }), [openColor, "12px", "12px"]);
    await page.locator('#main-menu [data-list-id="palette-list"]').click();
    await page.locator('[data-id="palette-task"] .task-open').click();
    await page.click("#task-list-trigger");
    const pickerDot = page.locator('#task-list-options [data-list-id="palette-list"] .list-color-dot');
    await pickerDot.waitFor();
    assert.equal(await pickerDot.evaluate(el => getComputedStyle(el).backgroundColor), openColor);
    await page.reload({ waitUntil: "networkidle" });
    await openSettings();
    assert.equal(await palette.inputValue(), "open-color");
    await palette.selectOption("classic");
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--accent-color-3A7BD5") === "#3A7BD5");
    assert.equal(await dot.evaluate(el => getComputedStyle(el).backgroundColor), classic);
    assert.equal(await storedColor(), "#3A7BD5");
    assert.deepEqual(errors, []);
    await page.emulateMedia({ colorScheme: "light" });
    await palette.selectOption("tailwind");
    await page.waitForFunction(() => document.documentElement.dataset.groupPalette === "tailwind");
    assert.equal(await dot.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(21, 93, 252)");
    assert.equal(await page.locator("#interface-accent-options input").count(), 21);
    await page.getByRole("radio", { name: "Фуксія", exact: true }).check();
    await page.waitForFunction(() => document.documentElement.dataset.accent === "fuchsia");
    const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
    assert.equal(await accent(), "#A800B7");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    assert.equal(await accent(), "#ED6AFF");
    assert.equal(await dot.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(81, 162, 255)");
    await page.reload({ waitUntil: "networkidle" });
    await openSettings();
    assert.equal(await palette.inputValue(), "tailwind");
    assert.equal(await page.getByRole("radio", { name: "Фуксія", exact: true }).isChecked(), true);
    assert.equal(await accent(), "#ED6AFF");
    assert.deepEqual(errors, []);
    console.log("accent palette passed: classic, Open Color, Tailwind, both themes, settings persistence");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
