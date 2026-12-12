const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

const colors = ["red", "#2D9E6B", "#D4A017", "#E05A3A", "#E05E87", "purple-tw", "lime", "#3A7BD5", "sand"];
const sandFill = "rgb(134, 124, 101)";

(async () => {
  const { browser, page, errors } = await openTestApp();
  page.setDefaultTimeout(5000);
  const assignment = page.locator("#today-group-options");
  const recoloring = page.locator("#today-group-recolor-options");
  const gray = page.locator('.today-group[data-group-id="gray"]');
  const border = group => group.evaluate(element => getComputedStyle(element).borderLeftColor);
  const plan = () => page.evaluate(() => appDb.get("settings", dayPlanId(activePlanDate())));
  const assertSand = async picker => {
    const swatches = picker.locator(".today-group-swatch");
    assert.deepEqual(await swatches.evaluateAll(dots => dots.map(dot => dot.parentElement.dataset.color)), colors);
    assert.equal(await swatches.last().evaluate(dot => getComputedStyle(dot).backgroundColor), sandFill);
  };
  try {
    await page.locator("html[data-appearance-ready]").waitFor({ state: "attached" });
    await page.evaluate(async () => {
      for (const [index, date] of [localDateValue(), nextLocalDate()].entries()) {
        const records = ["gray", "new"].map(id => createTask({ id: id + index, title: id, dueDate: date }));
        await taskDb.putMany(records);
        await settingsDb.saveTodayLayout(createTodayGroup(null, records, date, "#607D8B", [records[0].id], "gray"), date);
      }
      await refresh();
    });
    await page.click("#main-menu-open");
    await page.click("#settings-open");
    await page.selectOption("#accent-palette-select", "open-props");
    await page.locator("html[data-open-props]").waitFor({ state: "attached" });
    await page.click("#settings-close");
    await page.click("#main-menu-close");

    for (const [index, theme] of ["light", "dark"].entries()) {
      await page.emulateMedia({ colorScheme: theme });
      await page.locator(`html[data-theme="${theme}"]`).waitFor({ state: "attached" });
      await page.click(index ? "#day-switch" : "#nav-today");
      await page.locator(`.swipe-row[data-id="new${index}"]`).waitFor();
      const grayFill = await border(gray);
      assert.notEqual(grayFill, sandFill);
      if (!index) assert.equal(grayFill, "rgb(134, 142, 150)");
      await page.evaluate(id => selectTask(id), "new" + index);
      await page.click("#group-selected");
      await assertSand(assignment);
      const initial = await plan();
      await page.click("#today-group-cancel");
      assert.deepEqual(await plan(), initial);
      await page.click("#group-selected");
      await assignment.getByRole("button", { name: "Піщаний", exact: true }).click();
      const member = page.locator(`.today-group .swipe-row[data-id="new${index}"]`);
      await member.waitFor();
      const id = await member.evaluate(element => element.closest(".today-group").dataset.groupId);
      const group = page.locator(`.today-group[data-group-id="${id}"]`);
      assert.equal(await border(group), sandFill);
      await page.evaluate(id => selectTodayGroup(id), id);
      await page.click("#recolor-selected-group");
      await assertSand(recoloring);
      await recoloring.locator('[data-color="#3A7BD5"]').click();
      await page.waitForFunction(id => todayLayout.groups.find(group => group.id === id)?.color === "#3A7BD5", id);
      await page.evaluate(id => selectTodayGroup(id), id);
      await page.click("#recolor-selected-group");
      await recoloring.getByRole("button", { name: "Піщаний", exact: true }).click();
      await page.waitForFunction(id => todayLayout.groups.find(group => group.id === id)?.color === "sand", id);
      assert.equal(await border(group), sandFill);
      assert.equal(await border(gray), grayFill);
      assert.deepEqual((await plan()).groups.map(group => group.color).sort(), ["#607D8B", "sand"]);
    }
    await page.reload({ waitUntil: "networkidle" });
    for (const selector of ["#nav-today", "#day-switch"]) {
      await page.click(selector);
      await gray.waitFor();
      assert.deepEqual((await plan()).groups.map(group => group.color).sort(), ["#607D8B", "sand"]);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
