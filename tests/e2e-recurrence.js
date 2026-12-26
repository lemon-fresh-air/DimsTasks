const assert = require("node:assert/strict");
const { openTestApp, waitInPage } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp({ executablePath: null });
  try {
    await page.click("#nav-inbox");
    await page.openFullTaskEditor();
    await page.fill("#task-title", "Полив кожні 7 днів, усього 2 рази");
    await page.click("#task-repeat summary");
    assert.equal(await page.inputValue("#repeat-interval"), "7");
    await page.selectOption("#repeat-mode", "completion");
    await page.click("#task-editor-back");
    await page.locator("#task-editor").waitFor({ state: "hidden" });
    await page.reload();
    const card = page.locator(".task-card").filter({ hasText: "Полив" }).first();
    await card.waitFor();
    await card.locator(".toggle").click();
    await waitInPage(page, async () => (await taskDb.all()).some(task => task.title === "Полив" && task.status === "completed"));
    const records = await page.evaluate(async () => (await taskDb.all()).filter(task => task.title === "Полив"));
    assert.equal(records.length, 2);
    const next = records.find(task => task.status === "active");
    assert.equal(next.recurrence.remaining, 1);
    assert.equal(next.recurrence.mode, "completion");
    assert.equal(next.dueDate, await page.evaluate(() => upcomingAdvance(localDateValue(), 7)));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
