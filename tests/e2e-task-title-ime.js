const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    await page.click("#add-task-btn");
    const title = page.locator("#task-title");
    await title.fill("Назва завдання");
    await title.evaluate(input => input.setSelectionRange(6, 6));
    await page.setViewportSize({ width: 390, height: 500 });
    await title.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
    assert.deepEqual(await title.evaluate(input => [
      input === document.activeElement, input.value, input.selectionStart, input.selectionEnd
    ]), [true, "Назва завдання", 6, 6]);
    await page.keyboard.insertText("new ");

    // Model the viewport recovering and focus leaving the textarea.
    await page.setViewportSize({ width: 390, height: 844 });
    await title.blur();
    assert.equal(await title.isVisible(), true);
    assert.equal(await title.inputValue(), "Назва new завдання");
    await title.press("Enter");
    await title.waitFor({ state: "hidden" });
    await page.reload();

    const card = page.locator(".task-card").filter({ hasText: "Назва new завдання" });
    await card.waitFor();
    const id = await card.getAttribute("data-task-id");
    const box = await card.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForFunction(id => selectedTaskIds.has(id), id);
    await page.mouse.up();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
