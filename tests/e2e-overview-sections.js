const assert = require("node:assert/strict");
const { openTestApp } = require("./e2e-helper");

(async () => {
  const { browser, page, errors } = await openTestApp();
  try {
    await page.click("#nav-projects");
    await page.evaluate(async () => {
      const project = createProject({ title: "Тестовий проєкт" });
      await projectDb.put(project);
      await changeOverviewSections(() => [
        { id: "one", title: "Перша", collapsed: false, projectIds: [project.id] },
        { id: "two", title: "Друга", collapsed: false, projectIds: [] }
      ]);
      await loadProjects();
    });

    const headers = page.locator("#active-projects .projects-section-heading");
    const first = headers.filter({ hasText: "Перша" }).getByRole("button");
    const second = headers.filter({ hasText: "Друга" }).getByRole("button");
    const card = page.locator("#active-projects .project-card");
    const order = () => headers.evaluateAll(items => items.map(item => item.dataset.overviewSectionId));
    assert.equal(await headers.getByRole("button").count(), 2);
    await card.waitFor();

    const cdp = await page.context().newCDPSession(page);
    const touch = (type, point) => cdp.send("Input.dispatchTouchEvent", {
      type, touchPoints: point ? [point] : []
    });
    const point = async locator => {
      const box = await locator.boundingBox();
      return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    };
    await touch("touchStart", await point(first));
    await page.locator('[data-overview-section-id="one"].selected').waitFor();
    await touch("touchEnd");
    assert.equal(await first.getAttribute("aria-expanded"), "false");

    const start = await point(first);
    const target = await point(second);
    target.y += 20;
    const preview = page.locator(".drag-preview .projects-section-heading");

    await touch("touchStart", start);
    await touch("touchMove", target);
    await preview.waitFor();
    await touch("touchCancel");
    await preview.waitFor({ state: "detached" });
    assert.deepEqual(await order(), ["one", "two"]);

    await touch("touchStart", await point(first));
    await touch("touchMove", target);
    await preview.waitFor();
    await touch("touchEnd");
    await page.waitForFunction(() => document.querySelector("#active-projects [data-overview-section-id]").dataset.overviewSectionId === "two");
    assert.deepEqual(await page.evaluate(async () => (await settingsDb.projectOverviewSections()).sections.map(section => section.id)), ["two", "one"]);

    await page.reload();
    await page.click("#nav-projects");
    await first.click();
    await card.waitFor();
    assert.deepEqual(await order(), ["two", "one"]);

    await page.locator("#active-projects").evaluate(list =>
      Promise.allSettled(list.getAnimations({ subtree: true }).map(animation => animation.finished)));
    const headingTops = () => headers.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
    const initialTops = await headingTops();
    const source = await point(card);
    const destination = await point(second);
    await page.mouse.move(source.x, source.y);
    await page.mouse.down();
    await page.mouse.move(destination.x, destination.y, { steps: 8 });
    await page.locator(".project-drop-marker").waitFor();
    assert.deepEqual(await headingTops(), initialTops);
    await page.mouse.up();
    await page.locator('#active-projects [data-overview-section="two"]').waitFor();
    assert.equal(await card.count(), 1);
    assert.equal(await page.locator(".project-drag-preview").count(), 0);
    assert.deepEqual(errors, []);
    console.log("Overview section drag, cancellation, reload and neighbouring project drag passed");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
