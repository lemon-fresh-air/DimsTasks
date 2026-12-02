const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    const seed = await page.evaluate(async () => {
      const today = localDateValue();
      const date = upcomingAdvance(today, 3);
      const list = createList({ title: "Робочі справи" });
      const task = createTask({ title: "Перевірити рахунок", listId: list.id, dueDate: today, dueTime: "14:30" });
      await listDb.put(list);
      lists.push(list);
      const matches = Array.from({ length: 15 }, (_, index) => createTask({ title: `Перевірити документ ${index}` }));
      await taskDb.putMany([task, ...matches]);
      await refresh();
      return { today, date, id: task.id, listId: list.id };
    });
    const dialog = page.locator("#global-search");
    const input = page.locator("#global-search-input");
    const close = page.locator("#global-search-close");
    const result = dialog.locator(`[data-search-key="task:${seed.id}"] .global-search-quick-add`);
    const day = page.locator(`#upcoming-feed [data-date="${seed.date}"]`);
    const card = day.locator(`.swipe-row[data-id="${seed.id}"] .task-open`);
    const newTitle = "Підготувати новий звіт";
    const readTask = () => page.evaluate(async id => (await taskDb.all()).find(task => task.id === id), seed.id);

    async function hold(locator, outcome) {
      await locator.hover();
      await page.mouse.down();
      await outcome.waitFor();
      await page.mouse.up();
    }

    async function openSearch() {
      const action = page.locator("#fab-add-from-search");
      await hold(page.locator("#add-task-btn"), action);
      await action.click();
      await dialog.waitFor();
    }

    async function checkKeyboardGeometry() {
      await input.fill("Перевірити");
      await result.waitFor();
      const boxes = await dialog.evaluate(element => {
        const viewport = window.visualViewport;
        const { height, offsetTop } = viewport;
        const bounds = () => {
          const rect = element.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom, height: rect.height };
        };
        const before = bounds();
        Object.defineProperties(viewport, {
          height: { configurable: true, value: 220 },
          offsetTop: { configurable: true, value: 96 }
        });
        viewport.dispatchEvent(new Event("resize"));
        viewport.dispatchEvent(new Event("scroll"));
        const compact = bounds();
        const field = element.querySelector("input").getBoundingClientRect();
        const dismiss = element.querySelector("#global-search-close").getBoundingClientRect();
        const results = element.querySelector(".global-search-scroll");
        results.scrollTop = results.scrollHeight;
        const canScroll = results.clientHeight > 0 && results.scrollTop > 0;
        const lastAction = results.querySelector("li:last-child button").getBoundingClientRect();
        const actionVisible = lastAction.top >= results.getBoundingClientRect().top && lastAction.bottom <= compact.bottom;
        delete viewport.height;
        delete viewport.offsetTop;
        viewport.dispatchEvent(new Event("resize"));
        viewport.dispatchEvent(new Event("scroll"));
        results.scrollTop = 0;
        return { before, compact, restored: bounds(), height, offsetTop, canScroll, actionVisible,
          controlsVisible: [field, dismiss].every(rect => rect.top >= compact.top && rect.bottom <= compact.bottom) };
      });
      assert.ok(boxes.compact.top >= 96 && boxes.compact.bottom <= 316);
      assert.ok(boxes.compact.height < boxes.before.height);
      assert.ok(boxes.controlsVisible && boxes.canScroll && boxes.actionVisible);
      assert.deepEqual(boxes.restored, boxes.before);
      assert.equal(await input.inputValue(), "Перевірити");
    }

    await page.locator("#nav-upcoming").click();
    await day.locator("h2").click();
    await page.locator(`#upcoming-week [data-date="${seed.date}"][aria-pressed="true"]`).waitFor();
    await openSearch();
    await checkKeyboardGeometry();
    await close.click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await readTask()).dueDate, seed.today);

    await openSearch();
    await input.fill("рахунок");
    await result.click();
    await dialog.waitFor({ state: "hidden" });
    await card.waitFor();
    const moved = await readTask();
    assert.deepEqual([moved.dueDate, moved.dueTime, moved.listId], [seed.date, "14:30", seed.listId]);
    await hold(card, page.locator("#upcoming-screen.selection-mode"));
    assert.equal(await dialog.isVisible(), false);
    await page.keyboard.press("Escape");

    const form = page.locator("#quick-task-form");
    for (const button of ["Скасувати", "Додати"]) {
      await openSearch();
      await input.fill(newTitle);
      await dialog.getByRole("button", { name: "Створити завдання" }).click();
      assert.equal(await form.locator("#quick-task-title").inputValue(), newTitle);
      await form.getByRole("button", { name: button, exact: true }).click();
      await form.waitFor({ state: "hidden" });
      if (button === "Скасувати") {
        assert.equal(await page.evaluate(async title => (await taskDb.all()).some(task => task.title === title), newTitle), false);
      }
    }
    await day.getByText(newTitle, { exact: true }).waitFor();
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("#nav-upcoming").click();
    await day.getByText(newTitle, { exact: true }).waitFor();
    await card.waitFor();
    assert.equal((await readTask()).dueDate, seed.date);

    await page.locator("#nav-today").click();
    await openSearch();
    await dialog.getByRole("heading", { name: "Додати до «Сьогодні»" }).waitFor();
    await checkKeyboardGeometry();
    await result.click();
    await result.waitFor({ state: "detached" });
    const planned = await readTask();
    assert.deepEqual([planned.addedToTodayDate, planned.dueDate, planned.dueTime, planned.listId],
      [seed.today, seed.date, "14:30", seed.listId]);
    await close.click();
    assert.deepEqual(errors, []);
    console.log("Upcoming search, Today search, and visual viewport: PASS");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
