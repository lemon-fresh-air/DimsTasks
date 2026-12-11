const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    await page.evaluate(async () => {
      const list = createList({ id: "work", title: "Робота", kind: "regular" });
      const section = createSection({ id: "work-section", listId: list.id, title: "Поточне" });
      const taskRecords = [
        createTask({ id: "root", title: "Без секції", listId: list.id, position: 0 }),
        ...["a", "b", "c"].map((id, position) => createTask({
          id, title: `Завдання ${id}`, listId: list.id, sectionId: section.id, position
        }))
      ];
      await listDb.put(list);
      await sectionDb.applyChanges({ sections: [section], tasks: taskRecords });
      lists.push(list);
      sections.push(section);
      tasks.push(...taskRecords);
      openList(list.id);
    });

    const task = id => page.locator(`#task-list [data-id="${id}"] .task-open`);
    const dots = page.locator("#task-selection-more-trigger");
    const remove = page.locator("#remove-selected-list-section");
    const dialog = page.locator("#remove-selected-list-section-dialog");
    const section = page.locator('#task-list [data-section-id="work-section"]');
    await page.evaluate(() => selectTask("root"));
    await dots.click();
    assert.equal(await remove.isHidden(), true);
    await page.keyboard.press("Escape");
    await task("a").click();
    await task("b").click();
    await dots.click();
    assert.equal(await page.locator("#select-all-tasks").isHidden(), true);
    await remove.click();
    await dialog.getByRole("button", { name: "Скасувати" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await section.getByText("Завдання a").isVisible(), true);
    assert.equal(await page.evaluate(() => selectedTaskIds.size), 3);
    assert.equal(await page.evaluate(() => document.activeElement.id), "task-selection-more-trigger");

    await dots.click();
    await remove.click();
    await dialog.getByRole("button", { name: "Прибрати із секції" }).click();
    await dialog.waitFor({ state: "hidden" });
    const rootOrder = () => page.locator("#task-list > .swipe-row").evaluateAll(rows => rows.map(row => row.dataset.id));
    assert.deepEqual(await rootOrder(), ["root", "a", "b"]);
    assert.equal(await section.getByText("Завдання c").isVisible(), true);
    await page.reload();
    await page.waitForFunction(() => lists.some(list => list.id === "work"));
    await page.evaluate(() => openList("work"));
    assert.deepEqual(await rootOrder(), ["root", "a", "b"]);
    assert.deepEqual(await page.evaluate(async () => (await taskDb.all())
      .map(task => [task.id, task.listId, task.sectionId]).sort()), [
      ["a", "work", null], ["b", "work", null], ["c", "work", "work-section"], ["root", "work", null]
    ]);

    await page.evaluate(() => selectTask("a"));
    await page.click("#list-assign-section");
    await page.click('[data-assign-project-section="work-section"]');
    await section.getByText("Завдання a").waitFor();
    assert.deepEqual(errors, []);
    console.log("bulk removal from section: mixed selection, cancel, save, reload and reassignment passed");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
