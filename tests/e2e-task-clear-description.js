const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    await page.openFullTaskEditor();
    await page.fill("#task-title", "Тест очищення");
    await page.click("#task-description-edit");
    await page.locator("#task-description").fill("Опис із нотаткою");
    await page.click("#description-edit-save");
    const task = page.locator("#task-list .task-open").filter({ hasText: "Тест очищення" });
    await task.click();

    const description = page.locator("#task-description");
    const dialog = page.locator("#task-clear-description-dialog");
    const clear = page.locator("#task-clear-description");
    const openClearDialog = async () => {
      await page.click("#task-actions-trigger");
      await clear.click();
      await dialog.waitFor();
    };
    await openClearDialog();
    await dialog.getByRole("button", { name: "Скасувати" }).click();
    assert.equal(await description.innerText(), "Опис із нотаткою");
    await openClearDialog();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await description.innerText(), "Опис із нотаткою");

    await page.fill("#task-title", "Чернетка назви");
    await openClearDialog();
    await dialog.getByRole("button", { name: "Так, стерти" }).click();
    await page.getByRole("button", { name: "Додати опис", exact: true }).waitFor();
    assert.equal(await page.locator("#task-title").inputValue(), "Чернетка назви");
    const storedTask = await page.evaluate(async () => (await taskDb.all())[0]);
    assert.equal(storedTask.title, "Тест очищення");
    assert.equal(storedTask.description, "");

    await page.reload();
    await task.click();
    await description.waitFor({ state: "hidden" });
    await page.click("#task-actions-trigger");
    assert.equal(await clear.isVisible(), false);
    await page.click("#task-actions-trigger");

    await page.click("#task-description-edit");
    await description.fill("Новий опис");
    await page.click("#description-edit-save");
    await page.locator(".description-edit-mode").waitFor({ state: "hidden" });
    assert.equal(await description.innerText(), "Новий опис");
    assert.deepEqual(errors, []);
    console.log("clear task description: pass");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
