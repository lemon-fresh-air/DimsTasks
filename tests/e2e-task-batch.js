const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    const title = page.locator("#task-title");
    const quickTitle = page.locator("#quick-task-title");
    const quickDescription = page.locator("#quick-task-description");
    const editor = page.locator("#task-editor");
    const quick = page.locator("#quick-task-backdrop");
    const dialog = page.locator("#task-batch-dialog");
    const confirm = dialog.locator("[value=confirm]");
    const cancel = dialog.locator("[value=cancel]");
    const quickSave = quick.locator("[type=submit]");
    const add = page.locator("#add-task-btn");
    const back = page.locator("#task-editor-back");
    const readTasks = () => page.evaluate(() => taskDb.all());
    const records = async (prefix, field = "position") => (await readTasks())
      .filter(task => task.title.startsWith(prefix)).sort((a, b) => a[field] - b[field]);
    async function paste(field, text, intercepted = true) {
      const native = await field.evaluate((input, value) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", value);
        return input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      }, text);
      assert.equal(native, !intercepted);
      assert.equal(await dialog.isVisible(), false);
    }
    async function accept(label = "Додати 2 завдання") {
      await confirm.waitFor();
      assert.equal(await confirm.textContent(), label);
      assert.equal(await dialog.locator("h2").textContent(), label + "?");
      assert.equal(await dialog.getByRole("button").count(), 2);
      await confirm.click();
      await dialog.waitFor({ state: "hidden" });
    }
    async function submitQuick(input) {
      await paste(quickTitle, input);
      await quickSave.click();
      await accept();
      await quick.waitFor({ state: "hidden" });
    }

    await page.click("#nav-inbox");
    await page.openFullTaskEditor();
    await paste(title, "Чернетка 1\nЧернетка 2");
    await page.locator("#task-actions-trigger").click();
    const discard = page.locator("#task-delete");
    assert.equal((await discard.textContent()).trim(), "Видалити чернетку");
    await discard.click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(await dialog.isVisible(), false);
    assert.equal((await readTasks()).length, 0);

    await page.openFullTaskEditor();
    assert.equal(await title.inputValue(), "");
    const longLine = "3. " + "довгий текст ".repeat(18).trim();
    const draft = "  1. Рядок \r\n\r\n • 2. Рядок \r" + longLine;
    await paste(title, draft);
    const normalized = draft.replace(/\r\n?/g, "\n");
    assert.equal(await title.inputValue(), normalized);
    await title.press("Enter");
    await cancel.click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await title.inputValue(), normalized);
    await back.click();
    await cancel.click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await editor.isVisible(), true);
    assert.equal(await title.inputValue(), normalized);
    assert.equal((await readTasks()).length, 0);

    await page.setViewportSize({ width: 900, height: 844 });
    await page.click("#desktop-save-task");
    await accept("Додати 3 завдання");
    await editor.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 390, height: 844 });
    const inboxTitles = ["1. Рядок", "• 2. Рядок", longLine];
    assert.deepEqual(await page.locator("#task-list .task-text").allTextContents(), inboxTitles);
    assert.deepEqual((await readTasks()).sort((a, b) => a.position - b.position).map(task => task.title), inboxTitles);

    await page.openFullTaskEditor();
    await title.fill("Введено вручну");
    await title.press("Enter");
    await editor.waitFor({ state: "hidden" });
    await page.openFullTaskEditor();
    await paste(title, "Один рядок", false);
    // Synthetic paste does not perform the browser's default text insertion.
    await page.keyboard.insertText("Один рядок");
    await title.press("Enter");
    await editor.waitFor({ state: "hidden" });
    await page.openFullTaskEditor();
    await paste(title, "Лишився один\nВилучено");
    await title.fill("\n  Лишився один  \n");
    await title.press("Enter");
    await editor.waitFor({ state: "hidden" });
    assert.equal(await dialog.isVisible(), false);
    assert.equal((await readTasks()).length, 6);

    const ids = await page.evaluate(async () => {
      const list = await addList("Робота", { fromMainMenu: false });
      const section = createSection({ listId: list.id, title: "Підготовка" });
      await sectionDb.put(section);
      sections.push(section);
      const projectSection = { id: crypto.randomUUID(), title: "Етап", collapsed: false };
      const append = createProject({ title: "Проєкт з додаванням в кінець", defaultListId: list.id, projectSections: [projectSection] });
      const prepend = createProject({ title: "Проєкт з додаванням на початок", lastListId: list.id, addNewTasksFirst: true, projectSections: [projectSection] });
      await projectDb.put(append);
      await projectDb.put(prepend);
      projects.push(append, prepend);
      await taskDb.putMany([
        createTask({ title: "Секція 0", listId: list.id, sectionId: section.id }),
        ...[append, prepend].map(project => createTask({ title: "Крок наявний", listId: list.id,
          projectId: project.id, projectPosition: 0, projectSectionId: projectSection.id }))
      ]);
      await refresh();
      openList(list.id);
      return { list: list.id, section: section.id, append: append.id, prepend: prepend.id, projectSection: projectSection.id, inbox: INBOX_LIST_ID };
    });
    await page.locator("#task-list .list-section-add").click();
    await quickDescription.fill("Опис\nДругий рядок");
    await paste(quickTitle, "Секція 1\nСекція 2");
    await quickTitle.press("Enter");
    await cancel.click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await quickTitle.inputValue(), "Секція 1\nСекція 2");
    assert.equal(await quickDescription.inputValue(), "Опис\nДругий рядок");
    await quickSave.click();
    await accept();
    await quick.waitFor({ state: "hidden" });
    const section = await records("Секція ");
    assert.deepEqual(section.map(task => [task.title, task.listId, task.sectionId, task.position]), [
      ["Секція 1", ids.list, ids.section, 0], ["Секція 2", ids.list, ids.section, 1], ["Секція 0", ids.list, ids.section, 2]
    ]);
    assert.ok(section.slice(0, 2).every(task => task.description === "Опис\nДругий рядок"));

    for (const projectId of [ids.append, ids.prepend]) {
      await page.evaluate(id => { openProjects(); openProject(id); }, projectId);
      await page.locator('#project-task-list [data-section-id="' + ids.projectSection + '"] .list-section-add').click();
      await submitQuick("Крок 1\nКрок 2");
      const steps = (await records("Крок ", "projectPosition")).filter(task => task.projectId === projectId);
      assert.deepEqual(steps.map(task => task.title),
        projectId === ids.append ? ["Крок наявний", "Крок 1", "Крок 2"] : ["Крок 1", "Крок 2", "Крок наявний"]);
      assert.ok(steps.every(task => task.listId === ids.list && task.projectSectionId === ids.projectSection && !task.sectionId));
    }

    const [today, tomorrow] = await page.evaluate(() => [localDateValue(), nextLocalDate()]);
    await page.click("#nav-today");
    await add.click();
    await paste(title, "День 1\nДень 2");
    await back.click();
    await accept();
    await editor.waitFor({ state: "hidden" });
    assert.deepEqual(await page.locator("#task-list .task-text").allTextContents(), ["День 1", "День 2"]);
    await page.evaluate(() => selectTask(tasks.find(task => task.title === "День 1").id));
    await page.click("#group-selected");
    await page.click('[data-color="#3A7BD5"]');
    await page.locator(".today-group-add").click();
    await paste(quickTitle, "Група 1\nГрупа 2");

    // Fail the second put after the group and first task have been queued.
    await page.evaluate(() => {
      window.restorePut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (record, ...args) {
        if (record.title === "Група 2") throw new Error("Запланована помилка запису");
        return window.restorePut.call(this, record, ...args);
      };
    });
    const before = await page.evaluate(async () => ({ tasks: await taskDb.all(), plan: await settingsDb.todayLayout(localDateValue()) }));
    await quickSave.click();
    await accept();
    assert.equal(await quick.isVisible(), true);
    assert.equal(await quickTitle.inputValue(), "Група 1\nГрупа 2");
    const rolledBack = await page.evaluate(async () => ({ tasks: await taskDb.all(), plan: await settingsDb.todayLayout(localDateValue()) }));
    assert.deepEqual(rolledBack, before);
    await page.evaluate(() => { IDBObjectStore.prototype.put = window.restorePut; });
    await quickSave.click();
    await accept();
    await quick.waitFor({ state: "hidden" });
    const groupRows = page.locator(".today-group-tasks .task-text");
    await groupRows.nth(2).waitFor();
    assert.deepEqual(await groupRows.allTextContents(), ["Група 1", "Група 2", "День 1"]);
    assert.ok((await records("Група ")).every(task => task.dueDate === today || task.addedToTodayDate === today));

    await page.evaluate(() => openList(TOMORROW_LIST_ID));
    await add.click();
    await paste(title, "Завтра 1\nЗавтра 2");
    await back.click();
    await accept();
    await editor.waitFor({ state: "hidden" });
    assert.ok((await records("Завтра ")).every(task => task.dueDate === tomorrow));

    await page.click("#nav-upcoming");
    await add.click();
    await page.click("#date-picker-open");
    await page.click('[data-date-shortcut="tomorrow"]');
    await page.click("#date-picker-save");
    await paste(title, "Календар 1\nКалендар 2");
    await title.press("Enter");
    await accept();
    await editor.waitFor({ state: "hidden" });
    assert.ok((await records("Календар ")).every(task => task.dueDate === tomorrow));

    const savedCount = (await readTasks()).length;
    await page.reload();
    await page.click("#nav-today");
    await groupRows.nth(2).waitFor();
    assert.deepEqual(await groupRows.allTextContents(), ["Група 1", "Група 2", "День 1"]);
    assert.equal((await readTasks()).length, savedCount);
    assert.deepEqual(await page.evaluate(() => [2, 5, 11, 21, 24, 25].map(taskBatchLabel)),
      ["Додати 2 завдання", "Додати 5 завдань", "Додати 11 завдань", "Додати 21 завдання", "Додати 24 завдання", "Додати 25 завдань"]);
    await page.click("#nav-inbox");
    await page.openFullTaskEditor();
    await title.fill("Набрано 1");
    await title.press("Shift+Enter");
    await page.keyboard.insertText("Набрано 2");
    await back.click();
    await accept();
    await editor.waitFor({ state: "hidden" });
    assert.deepEqual((await records("Набрано")).map(task => task.title), ["Набрано 1", "Набрано 2"]);
    await page.reload();
    await page.click("#nav-inbox");
    assert.deepEqual(await page.locator("#task-list .task-text").filter({ hasText: "Набрано" }).allTextContents(), ["Набрано 1", "Набрано 2"]);

    assert.deepEqual(errors, []);
    console.log("Task batch creation passed");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

