const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    const ids = await page.evaluate(async () => {
      const list = createList({ title: "Список" });
      const listSections = ["Перша", "Друга"].map((title, position) =>
        createSection({ listId: list.id, title, position, collapsed: position === 1 }));
      const projectSections = ["Етап А", "Етап Б"].map((title, position) =>
        ({ id: crypto.randomUUID(), title, collapsed: position === 1 }));
      const project = createProject({ title: "Проєкт", projectSections });
      await listDb.put(list);
      await sectionDb.putMany(listSections);
      await projectDb.put(project);
      await settingsDb.changeProjectOverviewSections(() => ({
        sections: projectSections.map((section, i) => ({ ...section, projectIds: i ? [] : [project.id] }))
      }));
      for (const scope of [TODAY_LIST_ID, TOMORROW_LIST_ID]) {
        const date = activePlanDate(scope);
        const records = ["Перше", "Друге", "Поза групою"].map(title => createTask({ title, dueDate: date }));
        await taskDb.putMany(records);
        const groups = records.slice(0, 2).map((task, i) => ({
          id: crypto.randomUUID(), color: TODAY_GROUP_COLORS[i], title: task.title,
          taskIds: [task.id], collapsed: i === 1
        }));
        await settingsDb.saveTodayLayout({ date, groups, items: [
          ...groups.map(group => ({ type: "group", id: group.id })),
          { type: "task", id: records[2].id }
        ] }, date);
      }
      await refresh();
      return { list: list.id, project: project.id };
    });
    async function toggle(container, noun, expanded) {
      const label = `${expanded ? "Розгорнути" : "Згорнути"} всі ${noun}`;
      await page.getByRole("button", { name: label, exact: true })
        .and(page.locator(`[aria-controls="${container}"]`)).click();
      await page.waitForFunction(({ container, expanded }) =>
        document.querySelector(`.collapse-all[aria-controls="${container}"]`)
          .getAttribute("aria-expanded") === String(expanded), { container, expanded });
    }
    await page.evaluate(id => openList(id), ids.list);
    await toggle("task-list", "секції", false);
    await toggle("task-list", "секції", true);
    await page.locator("#nav-projects").click();
    await toggle("active-projects", "секції", false);
    await toggle("active-projects", "секції", true);
    await page.locator(`[data-project-id="${ids.project}"]`).click();
    await toggle("project-task-list", "секції", false);
    await page.getByRole("button", { name: /Згорнути секцію «Звичайні кроки»/ }).waitFor();
    await toggle("project-task-list", "секції", true);
    await page.locator("#nav-today").click();
    await toggle("task-list", "групи", false);
    await page.locator("#task-list").getByText("Поза групою").waitFor();
    await page.locator("#day-switch").click();
    await toggle("task-list", "групи", false);
    await toggle("task-list", "групи", true);
    await page.reload();
    await page.evaluate(() => openList(TODAY_LIST_ID));
    await page.getByRole("button", { name: "Розгорнути всі групи" }).waitFor();
    await toggle("task-list", "групи", true);
    assert.deepEqual(errors, []);
    console.log("Collapse all sections and day groups: PASS");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
