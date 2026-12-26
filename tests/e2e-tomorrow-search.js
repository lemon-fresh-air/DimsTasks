const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    const ids = await page.evaluate(async () => {
      const task = createTask({ title: "Незапланований дзвінок", addedToTodayDate: localDateValue() });
      await taskDb.putMany([task]);
      await refresh();
      return { quick: task.id };
    });
    const dialog = page.locator("#global-search");
    const input = page.locator("#global-search-input");
    const quickRow = page.locator(`[data-search-key="task:${ids.quick}"]`);
    const quickMenuItem = page.getByRole("menuitem", { name: "Додати з пошуку" });
    await page.click("#nav-today");
    await page.click("#day-switch");
    const openTomorrowSearch = async () => {
      await page.locator("#add-task-btn").hover();
      await page.mouse.down();
      await quickMenuItem.waitFor();
      await page.mouse.up();
      await quickMenuItem.click();
      await dialog.getByRole("heading", { name: "Додати до «Завтра»" }).waitFor();
    };
    await openTomorrowSearch();
    await input.fill("дзвін");
    await quickRow.locator(".global-search-open").click();
    await page.locator("#task-editor").waitFor();
    await page.click("#task-editor-back");
    await dialog.getByRole("heading", { name: "Додати до «Завтра»" }).waitFor();
    assert.equal(await input.inputValue(), "дзвін");
    await page.click("#global-search-close");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(async id => (await taskDb.all()).find(task => task.id === id).dueDate, ids.quick), null);
    await openTomorrowSearch();
    await input.fill("дзвін");
    await quickRow.getByRole("button", { name: "Додати до «Завтра»: Незапланований дзвінок" }).click();
    await quickRow.waitFor({ state: "detached" });
    assert.equal(await dialog.isVisible(), true);
    assert.equal(await page.evaluate(async id => {
      const task = (await taskDb.all()).find(item => item.id === id);
      return task.dueDate === nextLocalDate() && task.addedToTodayDate === localDateValue();
    }, ids.quick), true);
    await input.fill("Завтрашнє тестове завдання");
    await dialog.getByRole("button", { name: "Створити завдання" }).click();
    await page.locator("#quick-task-form").waitFor();
    await page.locator("#quick-task-form button[type=submit]").click();
    await page.locator("#quick-task-form").waitFor({ state: "hidden" });
    await page.reload({ waitUntil: "networkidle" });
    await page.click("#nav-today");
    if (await page.evaluate(() => activeListId !== TOMORROW_LIST_ID)) await page.click("#day-switch");
    await page.locator("#task-list").getByText("Незапланований дзвінок", { exact: true }).waitFor();
    await page.locator("#task-list").getByText("Завтрашнє тестове завдання", { exact: true }).waitFor();
    await page.locator("#add-task-btn").click();
    await page.locator("#task-editor").waitFor();
    await page.click("#task-editor-back");
    await page.locator("#task-editor").waitFor({ state: "hidden" });

    const menuOrders = await page.evaluate(() => {
      const ids = ["task-selection-more-menu", "upcoming-selection", "project-selection-more-menu"];
      return ids.map(id => [...document.querySelectorAll(`#${id} > button`)].slice(0, 3).map(button => button.textContent.trim()));
    });
    for (const order of menuOrders) {
      assert.deepEqual(order, ["Виділити все", "Додати до улюбленого", "Нагадування"]);
    }
    for (const menu of ["task-actions-menu", "upcoming-selection", "list-conversion-menu", "project-actions-menu"]) {
      const last = page.locator(`#${menu} > button`).last();
      assert.match((await last.textContent()).trim(), /^Видалити/);
    }
    assert.deepEqual(errors, []);
    console.log("Tomorrow quick search and menu ordering: PASS");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
