const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    const { listId, taskIds, date, inboxId } = await page.evaluate(async () => {
      const list = createList({ title: "Робочі справи" });
      const date = localDateValue();
      const records = ["Перше завдання", "Друге завдання"].map(title =>
        createTask({ title, listId: INBOX_LIST_ID, dueDate: date }));
      await listDb.put(list);
      await taskDb.putMany(records);
      await refresh();
      return { listId: list.id, taskIds: records.map(task => task.id), date, inboxId: INBOX_LIST_ID };
    });

    const readTasks = () => page.evaluate(async ids => {
      const records = await taskDb.all();
      return ids.map(id => {
        const task = records.find(record => record.id === id);
        return { listId: task.listId, dueDate: task.dueDate };
      });
    }, taskIds);
    const more = page.locator("#upcoming-more");
    const move = page.locator("#upcoming-selection-move");
    const options = page.locator("#upcoming-list-options");
    const rows = page.locator("#upcoming-feed .swipe-row");

    await page.locator("#nav-upcoming").click();
    await more.click();
    assert.equal(await move.isVisible(), false);
    await page.locator("#upcoming-selection-all").click();
    await more.click();
    await move.click();
    await options.waitFor();
    await page.keyboard.press("Escape");
    await options.waitFor({ state: "hidden" });
    assert.equal(await rows.and(page.locator(".selected")).count(), 2);
    assert.deepEqual(await readTasks(), taskIds.map(() => ({ listId: inboxId, dueDate: date })));

    await more.click();
    await move.click();
    await options.locator(".list-dropdown-search").fill("Робочі");
    await options.locator('[data-list-id="' + listId + '"]').click();
    await options.waitFor({ state: "hidden" });
    await page.locator("#upcoming-screen.selection-mode").waitFor({ state: "hidden" });
    assert.deepEqual(await readTasks(), taskIds.map(() => ({ listId, dueDate: date })));

    await page.reload({ waitUntil: "networkidle" });
    await page.locator("#nav-upcoming").click();
    for (const id of taskIds) {
      const row = rows.and(page.locator('[data-id="' + id + '"]'));
      await row.locator(".task-list-name", { hasText: "Робочі справи" }).waitFor();
      assert.equal(await row.evaluate(element => element.closest(".upcoming-feed-day").dataset.date), date);
    }
    assert.deepEqual(await readTasks(), taskIds.map(() => ({ listId, dueDate: date })));
    assert.deepEqual(errors, []);
    console.log("Upcoming move scenario passed");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
