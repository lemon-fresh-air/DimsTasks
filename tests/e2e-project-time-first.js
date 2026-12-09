const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    await page.click("#nav-projects");
    await page.click("#project-add");
    await page.fill("#project-create-title", "Термін проєкту");
    await page.click("#project-create-form button[type=submit]");
    await page.click("#project-edit-open");
    await page.click("#project-date-picker-open");
    await page.click("#time-picker-open");
    await page.fill("#time-display-hour", "18");
    await page.fill("#time-display-minute", "30");
    await page.click("#time-dialog-cancel");
    await page.locator("#time-dialog-backdrop").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#date-picker-value").textContent(), "Без дати");

    await page.click("#time-picker-open");
    await page.waitForFunction(() => document.activeElement === els.timeDisplayHour);
    await page.locator("#time-display-hour").pressSequentially("18");
    await page.waitForFunction(() => document.activeElement === els.timeDisplayMinute);
    await page.keyboard.type("07");
    assert.equal(await page.inputValue("#time-display-minute"), "07");
    await page.click("#time-dialog-save");
    await page.locator("#date-picker-backdrop").waitFor({ state: "hidden" });
    const today = await page.evaluate(() => localDateValue());
    assert.equal(await page.inputValue("#project-due-date"), today);
    assert.equal(await page.inputValue("#project-due-time"), "18:07");

    await page.click("#project-edit-close");
    await page.locator("#project-editor").waitFor({ state: "hidden" });
    await page.reload();
    await page.click("#nav-projects");
    await page.locator(".project-card").filter({ hasText: "Термін проєкту" }).click();
    await page.click("#project-edit-open");
    assert.equal(await page.inputValue("#project-due-date"), today);
    assert.equal(await page.inputValue("#project-due-time"), "18:07");
    assert.match(await page.locator("#project-date-label").textContent(), /18:07/);

    await page.click("#project-date-picker-open");
    await page.click('[data-date-shortcut="tomorrow"]');
    const field = page.locator("#time-picker-open");
    assert.equal(await field.innerText(), "Час\n18:07");
    await field.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await field.boundingBox();
    const touchPoints = [{ x: x + width / 2, y: y + height / 2 }];
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.locator("#time-dialog-backdrop").waitFor();
    assert.deepEqual(await page.locator("#time-display-hour").evaluate(input => ({
      focused: document.activeElement === input, start: input.selectionStart, end: input.selectionEnd
    })), { focused: true, start: 0, end: 2 });
    assert.equal(await page.locator("#time-dialog-cancel").evaluate(button => getComputedStyle(button).userSelect), "none");
    await page.fill("#time-display-hour", "09");
    await page.fill("#time-display-minute", "15");
    await page.click("#time-dialog-save");
    await page.locator("#date-picker-backdrop").waitFor({ state: "hidden" });
    const tomorrow = await page.evaluate(() => nextLocalDate());
    assert.equal(await page.inputValue("#project-due-date"), tomorrow);
    assert.equal(await page.inputValue("#project-due-time"), "09:15");
    await page.click("#project-edit-close");
    await page.locator("#project-editor").waitFor({ state: "hidden" });
    const saved = await page.evaluate(async () => (await projectDb.all())[0]);
    assert.equal(saved.dueDate, tomorrow);
    assert.equal(saved.dueTime, "09:15");
    await page.click("#project-edit-open");
    await page.click("#project-date-picker-open");
    await page.getByRole("button", { name: "Очистити час" }).click();
    assert.equal(await page.locator("#time-picker-label").textContent(), "Не задано");
    assert.equal(await page.locator("#time-picker-clear").isHidden(), true);
    await page.click("#date-picker-save");
    await page.click("#project-edit-close");
    await page.locator("#project-editor").waitFor({ state: "hidden" });
    const cleared = await page.evaluate(async () => (await projectDb.all())[0]);
    assert.equal(cleared.dueDate, tomorrow);
    assert.equal(cleared.dueTime || "", "");
    assert.deepEqual(errors, []);
    console.log("Project deadline: time first, cancel, reload, and date first passed");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
