const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    const ids = await page.evaluate(async () => {
      const project = createProject({ title: "Видимість кроків" });
      const steps = ["Перший", "Другий", "Третій"].map((title, projectPosition) =>
        createTask({ title, projectId: project.id, projectPosition }));
      await projectDb.put(project);
      await taskDb.putMany(steps);
      await loadProjects();
      await refresh();
      openProject(project.id);
      selectedTaskIds = new Set(steps.slice(1).map(task => task.id));
      renderOpenProject();
      return { project: project.id, first: steps[0].id, second: steps[1].id, third: steps[2].id };
    });
    const row = id => page.locator(`#project-task-list [data-id="${id}"]`);
    const more = page.locator("#project-selection-more-trigger");
    const action = page.locator("#project-show-outside");
    await more.click();
    assert.equal(await action.getAttribute("aria-checked"), "false");
    await page.keyboard.press("Escape");
    await action.waitFor({ state: "hidden" });
    assert.equal(await row(ids.second).evaluate(node => node.classList.contains("additional-project-step")), false);
    await more.click();
    await action.click();
    for (const id of [ids.second, ids.third]) {
      await page.locator(`#project-task-list [data-id="${id}"].additional-project-step`).waitFor();
    }
    await page.locator(`#project-task-list [data-id="${ids.first}"].current-project-step`).waitFor();
    await page.reload({ waitUntil: "networkidle" });
    await page.evaluate(() => openList(INBOX_LIST_ID));
    for (const id of [ids.first, ids.second, ids.third]) {
      await page.locator(`[data-id="${id}"]:visible`).waitFor();
    }
    const saved = await page.evaluate(async ({ second, third }) =>
      (await taskDb.all()).filter(task => [second, third].includes(task.id))
        .map(task => [task.showOutsideProject, task.dueDate, task.addedToTodayDate]), ids);
    assert.deepEqual(saved, [[true, null, null], [true, null, null]]);
    const today = await page.evaluate(async ({ first, second, third }) => {
      const date = localDateValue();
      const visible = tasks.filter(task => [first, second, third].includes(task.id))
        .map(task => ({ ...task, dueDate: date }));
      await taskDb.putMany(visible);
      await settingsDb.saveTodayLayout(createTodayGroup(null, visible, date, "#2D9E6B", [second, third], "green"), date);
      await refresh();
      openList(TODAY_LIST_ID);
      return date;
    }, ids);
    const todaySecond = page.locator(`[data-id="${ids.second}"]:visible`);
    await todaySecond.locator(".toggle").click();
    await todaySecond.waitFor({ state: "hidden" });
    await page.locator(`[data-id="${ids.first}"]:visible`).waitFor();
    const groupAfterCompletion = await page.evaluate(async date =>
      (await settingsDb.todayLayout(date))?.groups[0]?.taskIds, today);
    assert.deepEqual(groupAfterCompletion, [ids.third]);
    await page.evaluate(({ project, second, third }) => {
      openProject(project);
      selectedTaskIds = new Set([second, third]);
      renderOpenProject();
    }, ids);
    await more.click();
    assert.equal(await action.getAttribute("aria-checked"), "true");
    await action.click();
    await page.waitForFunction(({ third }) => tasks.find(task => task.id === third)?.showOutsideProject === false, ids);
    assert.deepEqual(await page.evaluate(async date => (await settingsDb.todayLayout(date))?.groups, today), []);
    await more.click();
    await page.locator("#project-detach-selected").click();
    await page.waitForFunction(({ second }) => tasks.find(task => task.id === second)?.projectId === null, ids);
    await page.evaluate(() => openList(INBOX_LIST_ID));
    await page.locator(`[data-id="${ids.second}"]:visible`).waitFor();
    assert.equal(await page.locator(`[data-id="${ids.third}"]:visible`).count(), 0);
    assert.deepEqual(errors, []);
    console.log("project step visibility: passed");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
