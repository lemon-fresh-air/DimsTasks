const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const code = fs.readFileSync(path.join(__dirname, "../src/js/model.js"), "utf8");
const inbox = "system-list-inbox";
const { planTrashRestore, trashRetention, trashExpiresAt } = vm.runInNewContext(
  `${code}\n({ planTrashRestore, trashRetention, trashExpiresAt })`, { INBOX_LIST_ID: inbox });
const createdAt = "2026-12-01T00:00:00.000Z";
const now = Date.parse(createdAt) + 86400000;
const project = { id: "project", title: "План", defaultListId: "gone", defaultListSectionId: "gone",
  lastListId: "gone", projectSections: [{ id: "phase" }] };
const task = { id: "task", projectId: project.id, projectPosition: 9, projectSectionId: "phase",
  listId: "gone", sectionId: "missing", status: "completed", dueDate: "2026-11-30", description: "Опис" };
const bundle = { id: "bundle", type: "project", entity: project, steps: [task], createdAt };
const step = { id: "step", type: "step", entity: task, steps: [], createdAt };
const data = { lists: [{ id: inbox }], sections: [], projects: [], tasks: [], settings: [], trash: [bundle, step] };

test("restoring a bundle preserves identity, status and surviving project sections", () => {
  const plan = planTrashRestore(data, [bundle.id], { now });
  assert.deepEqual({ ...plan.restoredProjects[0] }, { ...project, defaultListId: null, defaultListSectionId: null, lastListId: null });
  assert.deepEqual({ ...plan.restoredTasks[0] }, { ...task, listId: inbox, sectionId: null });
});

test("an independent step requires its parent or an explicit standalone restore", () => {
  assert.throws(() => planTrashRestore(data, [step.id], { now }), /Спочатку відновіть проєкт/);
  const { restoredTasks } = planTrashRestore(data, [step.id], { now, standalone: true });
  assert.deepEqual({ ...restoredTasks[0] }, { ...task, listId: inbox, sectionId: null,
    projectId: null, projectSectionId: null, projectPosition: null, showOutsideProject: false });
  const current = { ...data, lists: [...data.lists, { id: "gone" }], projects: [{ ...project, projectSections: [] }] };
  assert.deepEqual({ ...planTrashRestore(current, [step.id], { now }).restoredTasks[0] },
    { ...task, sectionId: null, projectSectionId: null });
});

test("restore rejects expired records and entity ID conflicts, and deduplicates requests", () => {
  assert.equal(trashRetention([]), 7);
  const settings = [{ id: "trash-retention", days: 2 }];
  const expiry = trashExpiresAt(bundle, 2);
  assert.throws(() => planTrashRestore({ ...data, settings }, [bundle.id], { now: expiry }), /вже немає в кошику/);
  assert.throws(() => planTrashRestore({ ...data, projects: [project] }, [bundle.id], { now }), /уже існує/);
  assert.throws(() => planTrashRestore({ ...data, tasks: [task] }, [bundle.id], { now }), /уже існує/);
  assert.throws(() => planTrashRestore({ ...data, trash: [] }, [bundle.id], { now }), /вже немає в кошику/);
  assert.equal(planTrashRestore(data, [bundle.id, bundle.id], { now }).restoredTasks.length, 1);
});
