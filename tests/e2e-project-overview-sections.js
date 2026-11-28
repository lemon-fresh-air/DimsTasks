const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    const original = await page.evaluate(async () => {
      const projects = ["Вдома", "Звіт", "Команда"].map((title, position) => createProject({
        title, position, projectSections: [{ id: "step-section", title: "Підготовка", collapsed: false }]
      }));
      const project = projects[1];
      const step = createTask({ title: "Зібрати дані", projectId: project.id, projectSectionId: "step-section" });
      await projectDb.putMany(projects);
      await taskDb.putMany([step]);
      await loadProjects();
      return { project, step };
    });
    await page.click("#nav-projects");
    const list = page.locator("#active-projects");
    const names = () => list.locator(".project-card-title").allTextContents();
    const section = title => list.getByRole("button", { name: new RegExp(title) }).filter({ has: page.locator(".list-section-label") });
    const dialog = page.locator("#projects-sections-dialog");
    const group = async () => {
      await page.click("#projects-selection-more");
      await page.click("#projects-move-to-section");
      await dialog.waitFor({ state: "visible" });
    };
    const select = async title => {
      const card = list.locator(".project-card").filter({ hasText: title });
      const box = await card.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.locator("#projects-selection-toolbar").waitFor();
      await page.mouse.up();
    };
    const saveName = async title => {
      await dialog.locator("#projects-section-name").fill(title);
      await dialog.getByRole("button", { name: "Зберегти" }).click();
    };

    await select("Звіт");
    await list.locator(".project-card").filter({ hasText: "Команда" }).click();
    await group();
    await dialog.locator("#projects-sections-close").click();
    assert.deepEqual(await names(), ["Вдома", "Звіт", "Команда"]);
    assert.equal(await page.locator("#projects-selection-count").textContent(), "Вибрано: 2");
    await group();
    await saveName("Робота");
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await list.locator(":scope > *").allTextContents(), ["Вдома0/0", "Робота2↕", "Звіт0/1", "Команда0/0"]);
    await section("Робота").click();
    await page.waitForFunction(() => document.querySelector("#active-projects .list-section-toggle").getAttribute("aria-expanded") === "false");
    assert.deepEqual(await names(), ["Вдома"]);

    await page.reload({ waitUntil: "networkidle" });
    await page.click("#nav-projects");
    assert.equal(await section("Робота").getAttribute("aria-expanded"), "false");
    await page.click("#projects-manage-sections");
    await saveName("робота");
    await dialog.getByRole("alert").waitFor();
    await saveName("Особисте");
    await dialog.getByRole("button", { name: "Перейменувати секцію «Особисте»" }).waitFor();
    await dialog.getByRole("button", { name: "Перейменувати секцію «Робота»" }).click();
    await saveName("Офіс");
    await dialog.getByRole("button", { name: "Перейменувати секцію «Офіс»" }).waitFor();
    await dialog.locator("#projects-sections-close").click();

    const handles = list.locator(".projects-section-handle");
    const [first, second] = await Promise.all([handles.nth(0).boundingBox(), handles.nth(1).boundingBox()]);
    await page.mouse.move(second.x + 16, second.y + 20);
    await page.mouse.down();
    await page.mouse.move(first.x + 16, first.y + 4, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector("#active-projects .list-section-label")?.textContent === "Особисте");

    await section("Офіс").click();
    await list.locator(".project-card").filter({ hasText: "Звіт" }).click();
    await page.locator("#project-task-list").getByText("Зібрати дані").waitFor();
    await page.click("#project-back");

    await page.click("#projects-manage-sections");
    await dialog.getByRole("button", { name: "Розпустити секцію «Офіс»" }).click();
    await dialog.getByRole("button", { name: "Розпустити секцію «Офіс»" }).waitFor({ state: "detached" });
    await dialog.locator("#projects-sections-close").click();
    assert.deepEqual(await names(), ["Вдома", "Звіт", "Команда"]);
    const persisted = await page.evaluate(async ({ project, step }) => ({
      project: await appDb.get("projects", project.id),
      step: await appDb.get("tasks", step.id),
      layout: await settingsDb.projectOverviewSections()
    }), original);
    assert.deepEqual(persisted.project, original.project);
    assert.deepEqual(persisted.step, original.step);
    assert.deepEqual(persisted.layout.sections.map(item => item.title), ["Особисте"]);
    assert.deepEqual(errors, []);
    console.log("project overview sections: create, multi-move, cancel, collapse, reload, rename, drag, dissolve, open project");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
