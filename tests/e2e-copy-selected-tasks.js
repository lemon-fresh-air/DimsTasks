const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    await page.context().addInitScript(() => {
      window.clipboardWrites = [];
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async text => window.clipboardWrites.push(text) }
      });
    });
    await page.reload({ waitUntil: "networkidle" });
    const ids = await page.evaluate(async () => {
      const list = createList({ title: "Список для копіювання" });
      const project = createProject({ title: "Проєкт для копіювання" });
      const dueDate = localDateValue();
      const plain = createTask({ title: "Звичайне", description: "Рядок 1\nРядок 2", listId: list.id, position: 0, dueDate });
      const converted = createTask({ title: "Колишній проєкт", description: "Опис проєкту", listId: list.id, position: 1, dueDate,
        savedProjectLayout: { projectSections: [{ id: "plan", title: "План", collapsed: false }],
          unsectionedPosition: 1, unsectionedCollapsed: false, unsectionedHidden: false },
        savedSteps: [
          { title: "Крок у секції", description: "Деталі\nЩе рядок", status: "completed", projectSectionId: "plan", listId: list.id },
          { title: "Окремий крок", description: "", status: "active", listId: list.id }
        ] });
      const noDescription = createTask({ title: "Без опису", listId: list.id, position: 2 });
      const step = createTask({ title: "Поточний крок", projectId: project.id, projectPosition: 0 });
      await listDb.put(list);
      await projectDb.put(project);
      await taskDb.putMany([plain, converted, noDescription, step]);
      await refresh();
      openList(list.id);
      return { list: list.id, project: project.id, plain: plain.id, converted: converted.id, empty: noDescription.id, step: step.id };
    });

    const plain = "Звичайне\nРядок 1\nРядок 2";
    const converted = "# Колишній проєкт\n\nОпис проєкту\n\n## План\n\n- [x] Крок у секції\n      Деталі\n      Ще рядок\n\n## Без секції\n\n- [ ] Окремий крок";
    const writes = () => page.evaluate(() => window.clipboardWrites);
    const saved = () => page.evaluate(async () => (await taskDb.all()).sort((a, b) => a.id.localeCompare(b.id)));
    const original = await saved();

    await page.evaluate(({ empty, converted, plain }) => {
      selectTask(empty);
      toggleTaskSelection(converted);
      toggleTaskSelection(plain);
    }, ids);
    const more = page.locator("#task-selection-more-trigger");
    await more.click();
    await page.keyboard.press("Escape");
    await page.locator("#task-selection-more-menu").waitFor({ state: "hidden" });
    assert.deepEqual(await writes(), []);
    await more.click();
    assert.equal(await page.locator("#duplicate-selected-task").isHidden(), true);
    await page.click("#copy-selected-tasks");
    await page.locator("#toast .toast-message").filter({ hasText: "Скопійовано завдань: 3" }).waitFor();
    assert.deepEqual(await writes(), [[plain, converted, "Без опису"].join("\n\n")]);
    assert.equal(await page.locator("#task-list .swipe-row.selected").count(), 3);

    await page.evaluate(id => selectTask(id), ids.plain);
    await more.click();
    await page.click("#duplicate-selected-task");
    await page.locator("#duplicate-task-dialog").waitFor();
    await page.click("#duplicate-task-cancel");
    await page.locator("#duplicate-task-dialog").waitFor({ state: "hidden" });

    await page.evaluate(({ project, step }) => {
      openProject(project);
      selectTask(step);
    }, ids);
    await page.click("#project-selection-more-trigger");
    await page.click("#project-copy-selected");
    assert.equal((await writes()).at(-1), "Поточний крок");

    await page.click("#nav-upcoming");
    await page.click("#upcoming-more");
    assert.equal(await page.locator("#upcoming-selection-copy").isHidden(), true);
    await page.click("#upcoming-selection-all");
    await page.click("#upcoming-more");
    const upcomingOrder = await page.locator("#upcoming-feed .swipe-row.selected").evaluateAll(rows => rows.map(row => row.dataset.id));
    assert.equal(upcomingOrder.length, 2);
    await page.click("#upcoming-selection-copy");
    assert.equal((await writes()).at(-1), upcomingOrder.map(id => id === ids.plain ? plain : converted).join("\n\n"));

    await page.reload({ waitUntil: "networkidle" });
    assert.deepEqual(await saved(), original);
    assert.deepEqual(errors, []);
    console.log("Copy selected tasks as text: passed");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
