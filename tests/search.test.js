const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const context = vm.createContext({});
vm.runInContext(readFileSync(path.join(__dirname, "../src/js/search.js"), "utf8"), context);
const { prepareSearchEntries, searchEntries } = context;
const entries = prepareSearchEntries([
  { id: "task", title: "Купити в магазині масло", description: "", type: "task" },
  { id: "list", title: "Магазин", description: "", type: "list" },
  { id: "project", title: "Об’єкт", description: "Знайти магазин", type: "project" },
  { id: "done", title: "Магазинчик", description: "", type: "task", completed: true }
]);
const ids = (query, options) => Array.from(searchEntries(entries, query, options), result => result.entry.id);

test("ranks full titles, literal and partial matches, and filters by type and status", () => {
  assert.deepEqual(ids("МАГАЗИН"), ["list", "task", "project"]);
  assert.deepEqual(ids("магаз", { type: "task", includeCompleted: true }), ["task", "done"]);
  assert.deepEqual(ids("газин").sort(), ["list", "project", "task"]);
  assert.deepEqual(ids("зині"), ["task"]);
  assert.deepEqual(ids("ма"), ["task", "list", "project"]);
  assert.deepEqual(ids("аг"), []);
  assert.deepEqual(ids("м"), []);
});

test("requires every term, allows reordered terms and normalizes Ukrainian apostrophes", () => {
  assert.deepEqual(ids("масло в магаз"), ["task"]);
  assert.deepEqual(ids("масло аптек"), []);
  assert.deepEqual(ids("об'єкт"), ["project"]);
});

test("allows a single adjacent transposition and returns original highlight offsets", () => {
  assert.deepEqual(ids("маагзин"), ["list", "project"]);
  assert.deepEqual(ids("мга"), []);
  const match = searchEntries(entries, "зині")[0].titleMatches[0];
  assert.equal(entries[0].title.slice(match.start, match.end), "зині");
  const accent = prepareSearchEntries([{ title: "І\u0308жа", description: "", type: "task" }]);
  const result = searchEntries(accent, "ЇЖА")[0];
  assert.equal(result.entry.title.slice(result.titleMatches[0].start, result.titleMatches[0].end), "І\u0308жа");
});

test("gives active lists priority in task slots while preserving rank within each group", () => {
  const mixed = prepareSearchEntries([
    { id: "archived-exact", title: "Маяк", description: "", type: "task", listArchived: true },
    { id: "list", title: "Маяк білий", description: "", type: "list" },
    { id: "active-title", title: "Маяк високий", description: "", type: "task" },
    { id: "archived-title", title: "Маяк старий", description: "", type: "task", listArchived: true },
    { id: "project", title: "Маяк червоний", description: "", type: "project" },
    { id: "active-description", title: "Споруда", description: "Маяк", type: "task" }
  ]);
  const resultIds = activeListsFirst => Array.from(
    searchEntries(mixed, "маяк", { activeListsFirst }), result => result.entry.id
  );
  assert.deepEqual(resultIds(false),
    ["archived-exact", "list", "active-title", "archived-title", "project", "active-description"]);
  assert.deepEqual(resultIds(true),
    ["active-title", "list", "active-description", "archived-exact", "project", "archived-title"]);
});

test("prioritizes active tasks before slicing and returns archived-only matches", () => {
  const archived = Array.from({ length: 31 }, (_, index) => ({
    id: String(index), title: "Маяк " + String(index).padStart(2, "0"),
    description: "Вежа", type: "task", listArchived: true
  }));
  const prepared = prepareSearchEntries([
    ...archived,
    { id: "active", title: "Споруда", description: "Маяк", type: "task" }
  ]);
  const matches = query => Array.from(
    searchEntries(prepared, query, { type: "task", activeListsFirst: true }), result => result.entry.id
  );
  assert.deepEqual(matches("маяк").slice(0, 30), ["active", ...archived.slice(0, 29).map(entry => entry.id)]);
  assert.deepEqual(matches("вежа"), archived.map(entry => entry.id));
});
