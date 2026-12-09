const DB_NAME = "dims-tasks-db";
const DB_VERSION = 4;
const STORE_NAMES = ["lists", "sections", "projects", "tasks", "settings", "trash"];
const INBOX_LIST_ID = "system-list-inbox";
const TODAY_LIST_ID = "system-list-today";
const TOMORROW_LIST_ID = "system-list-tomorrow";
const APPEARANCE_SETTINGS_ID = "appearance";
const TASK_DEFAULTS_SETTINGS_ID = "task-defaults";
const WORKFLOW_SETTINGS_ID = "workflow";
const BACKUP_NAMING_SETTINGS_ID = "backup-naming";
const NAVIGATION_SETTINGS_ID = "navigation";
const CALENDAR_RANGE_SETTINGS_ID = "calendar-range";
const CALENDAR_RANGE_MODES = ["month", "3-weeks", "2-weeks", "1-week"];
const TODAY_LAYOUT_SETTINGS_ID = "today-layout";
const START_SCREEN_IDS = ["today", "upcoming", "projects", "inbox", "overview"];

function ensureIndex(store, name, keyPath, options = {}) {
  if (!store.indexNames.contains(name)) store.createIndex(name, keyPath, options);
}

function configureStore(db, transaction, name) {
  const store = db.objectStoreNames.contains(name)
    ? transaction.objectStore(name)
    : db.createObjectStore(name, { keyPath: "id" });
  if (name === "lists") {
    ensureIndex(store, "by-kind", "kind");
    ensureIndex(store, "by-position", "position");
  }
  if (name === "sections") {
    ensureIndex(store, "by-list", "listId");
    ensureIndex(store, "by-list-position", ["listId", "position"]);
  }
  if (name === "projects") {
    ensureIndex(store, "by-status", "status");
    ensureIndex(store, "by-position", "position");
  }
  if (name === "tasks") {
    ensureIndex(store, "by-list", "listId");
    ensureIndex(store, "by-section", "sectionId");
    ensureIndex(store, "by-project", "projectId");
    ensureIndex(store, "by-status", "status");
    ensureIndex(store, "by-due-date", "dueDate");
    ensureIndex(store, "by-list-status", ["listId", "status"]);
    ensureIndex(store, "by-project-position", ["projectId", "projectPosition"]);
  }
  return store;
}

function migrateLegacyTasks(store) {
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    const task = cursor.value;
    const completed = task.status === "completed" || task.done === true;
    cursor.update({
      ...task,
      entityVersion: task.entityVersion || 1,
      customFields: task.customFields || {},
      listId: task.listId || INBOX_LIST_ID,
      sectionId: task.sectionId ?? null,
      projectId: task.projectId ?? null,
      description: task.description || "",
      status: completed ? "completed" : "active",
      completedAt: completed ? (task.completedAt || task.updatedAt || new Date().toISOString()) : null,
      dueTime: task.dueTime ?? null,
      position: Number.isFinite(task.position) ? task.position : 0,
      projectPosition: Number.isFinite(task.projectPosition) ? task.projectPosition : null,
      returnedToInboxAt: task.returnedToInboxAt ?? null
    });
    cursor.continue();
  };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = event => {
      const db = request.result;
      const transaction = request.transaction;
      const stores = Object.fromEntries(STORE_NAMES.map(name => [name, configureStore(db, transaction, name)]));
      if (event.oldVersion < 2) {
        const now = new Date().toISOString();
        stores.lists.put({ id: INBOX_LIST_ID, entityVersion: 1, title: "Інбокс", description: "", kind: "inbox", position: 0, customFields: {}, createdAt: now, updatedAt: now });
        migrateLegacyTasks(stores.tasks);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Оновлення бази заблоковане іншою вкладкою DimsTasks"));
  });
}

async function transact(storeNames, mode, action) {
  const names = Array.isArray(storeNames) ? storeNames : [storeNames];
  const op = mode === "readwrite" && typeof diagnostics !== "undefined" ? diagnostics.transaction(names) : null;
  if (mode === "readwrite" && typeof currentLocalDate !== "undefined" && localDateValue() !== currentLocalDate) {
    if (op) diagnostics.capture("operation.rejected", op);
    throw new Error("Настала нова доба");
  }
  const db = await openDatabase().catch(error => {
    if (op) diagnostics.error(op, error, "transaction");
    throw error;
  });
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(names, mode);
      if (mode === "readwrite" && typeof currentLocalDate !== "undefined" && localDateValue() !== currentLocalDate) {
        throw new Error("Настала нова доба");
      }
      action(tx, Object.fromEntries(names.map(name => [name, tx.objectStore(name)])));
    } catch (error) {
      tx?.abort();
      if (op) { diagnostics.error(op, error, "transaction");
        if (tx) diagnostics.capture("write.aborted", op, { stores: names }); }
      db.close();
      reject(error);
      return;
    }
    tx.oncomplete = () => {
      db.close();
      if (op) diagnostics.capture("write.committed", op, { stores: names });
      resolve();
    };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => {
      db.close();
      const error = tx.error || new Error("Транзакцію скасовано");
      if (op) {
        diagnostics.capture("write.aborted", op, { stores: names });
        diagnostics.error(op, tx.error || new DOMException("", "AbortError"), "transaction");
      }
      reject(error);
    };
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const appDb = {
  all: async storeName => {
    const db = await openDatabase();
    try { return await requestResult(db.transaction(storeName, "readonly").objectStore(storeName).getAll()); }
    finally { db.close(); }
  },
  get: async (storeName, id) => {
    const db = await openDatabase();
    try { return await requestResult(db.transaction(storeName, "readonly").objectStore(storeName).get(id)); }
    finally { db.close(); }
  },
  put: (storeName, record) => transact(storeName, "readwrite", (_tx, stores) => stores[storeName].put(record)),
  delete: (storeName, id) => transact(storeName, "readwrite", (_tx, stores) => stores[storeName].delete(id)),
  exportAll: async () => {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAMES, "readonly");
      const data = {};
      for (const name of STORE_NAMES) {
        tx.objectStore(name).getAll().onsuccess = event => { data[name] = event.target.result; };
      }
      tx.oncomplete = () => { db.close(); resolve(data); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error("Не вдалося прочитати дані")); };
    });
  },
  replaceAll: data => transact(STORE_NAMES, "readwrite", (_tx, stores) => {
    for (const name of STORE_NAMES) {
      stores[name].clear();
      for (const record of data[name] || []) stores[name].put(record);
    }
    if (!(data.lists || []).some(list => list.id === INBOX_LIST_ID)) {
      const now = new Date().toISOString();
      stores.lists.put({ id: INBOX_LIST_ID, entityVersion: 1, title: "Інбокс", description: "", kind: "inbox", position: 0, customFields: {}, createdAt: now, updatedAt: now });
    }
  }),
  clearUserData: selection => transact(STORE_NAMES, "readwrite", (_tx, stores) => {
    const now = new Date().toISOString();
    const taskRequest = stores.tasks.openCursor();
    taskRequest.onsuccess = () => {
      const cursor = taskRequest.result;
      if (!cursor) return;
      const task = cursor.value;
      const completed = task.status === "completed" || task.done === true;
      if ((completed && selection.completed) || (!completed && selection.active)) cursor.delete();
      else if (selection.lists || selection.projects) cursor.update({ ...task,
        ...(selection.lists ? { listId: INBOX_LIST_ID, sectionId: null } : {}),
        ...(selection.projects ? { projectId: null, projectSectionId: null, showOutsideProject: false, projectPosition: null } : {}),
        updatedAt: now });
      cursor.continue();
    };
    if (selection.lists) {
      stores.sections.clear();
      stores.lists.clear();
      stores.lists.put({ id: INBOX_LIST_ID, entityVersion: 1, title: "Інбокс", description: "", kind: "inbox", position: 0, customFields: {}, createdAt: now, updatedAt: now });
      stores.settings.delete(TASK_DEFAULTS_SETTINGS_ID);
    }
    if (selection.projects) {
      stores.projects.clear();
      stores.settings.delete(PROJECT_OVERVIEW_SECTIONS_ID);
    }
    else if (selection.lists) {
      const projectRequest = stores.projects.openCursor();
      projectRequest.onsuccess = () => {
        const cursor = projectRequest.result;
        if (!cursor) return;
        cursor.update({ ...cursor.value, lastListId: null, defaultListId: null, defaultListSectionId: null, updatedAt: now });
        cursor.continue();
      };
    }
    if (selection.completed && selection.active && selection.lists && selection.projects && selection.settings) stores.trash.clear();
    if (selection.settings) stores.settings.clear();
    else if (selection.active) {
      const settingsRequest = stores.settings.openCursor();
      settingsRequest.onsuccess = () => {
        const cursor = settingsRequest.result;
        if (!cursor) return;
        if (cursor.key === TODAY_LAYOUT_SETTINGS_ID || String(cursor.key).startsWith("day-plan:")) cursor.delete();
        cursor.continue();
      };
    }
  }),
  mergeAll: async (incoming, merge) => {
    const op = diagnostics.transaction(STORE_NAMES);
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAMES, "readwrite");
      const stores = Object.fromEntries(STORE_NAMES.map(name => [name, tx.objectStore(name)]));
      const local = {};
      let result;
      let failure;
      for (const name of STORE_NAMES) {
        stores[name].getAll().onsuccess = event => {
          local[name] = event.target.result;
          if (Object.keys(local).length !== STORE_NAMES.length) return;
          try {
            result = merge(local, incoming);
            for (const storeName of STORE_NAMES) {
              stores[storeName].clear();
              for (const record of result.data[storeName]) stores[storeName].put(record);
            }
          } catch (error) {
            failure = error;
            tx.abort();
          }
        };
      }
      tx.oncomplete = () => { db.close(); diagnostics.capture("write.committed", op, { stores: STORE_NAMES }); resolve(result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => {
        db.close();
        const error = failure || tx.error || new Error("Злиття скасовано");
        diagnostics.capture("write.aborted", op, { stores: STORE_NAMES });
        diagnostics.error(op, error, "transaction");
        reject(error);
      };
    });
  }
};

const taskDb = {
  all: () => appDb.all("tasks"),
  put: task => appDb.put("tasks", task),
  delete: id => taskDb.deleteMany([id]),
  putMany: tasks => transact("tasks", "readwrite", (_tx, stores) => {
    for (const task of tasks) stores.tasks.put(task);
  }),
  setProjectStepVisibility: (projectId, ids, show) => transact(["tasks", "projects", "settings"], "readwrite", (_tx, stores) => {
    const project = stores.projects.get(projectId);
    project.onsuccess = () => {
      if (project.result?.status !== "active") return;
      const records = stores.tasks.getAll();
      records.onsuccess = () => {
        const selected = new Set(ids);
        const changed = records.result.filter(task => task.projectId === projectId && selected.has(task.id)
          && task.status === "active" && !isTaskCompleted(task) && (task.showOutsideProject === true) !== show);
        if (!changed.length) return;
        const updatedAt = nowIso();
        for (const task of changed) stores.tasks.put({ ...task, showOutsideProject: show, updatedAt });
        if (show) return;
        const currentId = currentProjectTask(records.result, projectId, [project.result])?.id;
        const hiddenIds = new Set(changed.filter(task => task.id !== currentId).map(task => task.id));
        if (!hiddenIds.size) return;
        const cursor = stores.settings.openCursor();
        cursor.onsuccess = () => {
          const entry = cursor.result;
          if (!entry) return;
          const plan = entry.value;
          if (plan.id === dayPlanId(plan.date) && isValidDayPlanShape(plan) && plan.date >= localDateValue()) {
            const groups = plan.groups.map(group => ({ ...group, taskIds: group.taskIds.filter(id => !hiddenIds.has(id)) }))
              .filter(group => group.taskIds.length);
            const groupIds = new Set(groups.map(group => group.id));
            const items = plan.items.filter(item => item.type === "group" ? groupIds.has(item.id) : !hiddenIds.has(item.id));
            if (items.length !== plan.items.length || groups.some((group, index) => group.taskIds.length !== plan.groups[index].taskIds.length)) {
              if (items.length) entry.update({ ...plan, groups, items, updatedAt });
              else entry.delete();
            }
          }
          entry.continue();
        };
      };
    };
  }),
  insertBlock: (prepare, date = null) => transact(date ? ["tasks", "settings"] : "tasks", "readwrite", (tx, stores) => {
    const tasks = stores.tasks.getAll();
    const plan = date ? stores.settings.get(dayPlanId(date)) : null;
    const write = () => {
      try {
        const previous = plan?.result || null;
        const changes = prepare(tasks.result, previous);
        if (changes.layout) {
          const now = new Date().toISOString();
          stores.settings.put({ id: dayPlanId(date), entityVersion: 1, date,
            groups: changes.layout.groups, items: changes.layout.items, createdAt: previous?.createdAt || now, updatedAt: now });
        }
        for (const task of changes.tasks) stores.tasks.put(task);
      } catch (error) {
        diagnostics.error(diagnostics.context(), error);
        tx.abort();
      }
    };
    if (plan) plan.onsuccess = write;
    else tasks.onsuccess = write;
  }),
  restoreDetached: (originals, expected, projectId) => transact(["tasks", "projects"], "readwrite", (tx, stores) => {
    const request = stores.tasks.getAll();
    request.onsuccess = () => {
      const current = new Map(request.result.map(task => [task.id, task]));
      if (expected.some(task => current.get(task.id)?.updatedAt !== task.updatedAt
        || current.get(task.id)?.projectId !== task.projectId
        || current.get(task.id)?.listId !== task.listId)) { tx.abort(); return; }
      const projectRequest = stores.projects.get(projectId);
      projectRequest.onsuccess = () => {
        if (!projectRequest.result) { tx.abort(); return; }
        for (const task of originals) stores.tasks.put(task);
      };
    };
  }),
  deleteMany: ids => moveToTrash({ taskIds: ids }),
  replaceAll: tasks => transact("tasks", "readwrite", (_tx, stores) => {
    stores.tasks.clear();
    for (const task of tasks) stores.tasks.put(task);
  })
};

const listDb = {
  all: () => appDb.all("lists"),
  put: list => appDb.put("lists", list),
  putMany: lists => transact("lists", "readwrite", (_tx, stores) => {
    for (const list of lists) stores.lists.put(list);
  }),
  deleteAndMoveTasksToInbox: (listId, updatedAt) => transact(["lists", "sections", "tasks"], "readwrite", (_tx, stores) => {
    const taskRequest = stores.tasks.index("by-list").openCursor(IDBKeyRange.only(listId));
    taskRequest.onsuccess = () => {
      const cursor = taskRequest.result;
      if (!cursor) {
        stores.lists.delete(listId);
        return;
      }
      cursor.update({ ...cursor.value, listId: INBOX_LIST_ID, sectionId: null, updatedAt });
      cursor.continue();
    };
    const sectionRequest = stores.sections.index("by-list").openKeyCursor(IDBKeyRange.only(listId));
    sectionRequest.onsuccess = () => {
      const cursor = sectionRequest.result;
      if (!cursor) return;
      stores.sections.delete(cursor.primaryKey);
      cursor.continue();
    };
  }),
  deleteManyAndMoveTasksToInbox: (listIds, updatedAt) => transact(["lists", "sections", "tasks"], "readwrite", (_tx, stores) => {
    for (const listId of listIds) {
      stores.lists.delete(listId);
      const taskRequest = stores.tasks.index("by-list").openCursor(IDBKeyRange.only(listId));
      taskRequest.onsuccess = () => {
        const cursor = taskRequest.result;
        if (!cursor) return;
        cursor.update({ ...cursor.value, listId: INBOX_LIST_ID, sectionId: null, updatedAt });
        cursor.continue();
      };
      const sectionRequest = stores.sections.index("by-list").openKeyCursor(IDBKeyRange.only(listId));
      sectionRequest.onsuccess = () => {
        const cursor = sectionRequest.result;
        if (!cursor) return;
        stores.sections.delete(cursor.primaryKey);
        cursor.continue();
      };
    }
  }),
  restoreDeleted: ({ lists, sections, tasks }) => transact(["lists", "sections", "tasks"], "readwrite", (_tx, stores) => {
    for (const list of lists) stores.lists.put(list);
    for (const section of sections) stores.sections.put(section);
    for (const task of tasks) stores.tasks.put(task);
  })
};

const sectionDb = {
  applyChanges: ({ sections = [], tasks = [], deletedSectionIds = [], deletedTaskIds = [] }) => {
    const update = stores => {
      for (const section of sections) stores.sections.put(section);
      for (const task of tasks) stores.tasks.put(task);
      for (const id of deletedSectionIds) stores.sections.delete(id);
    };
    return deletedTaskIds.length ? moveToTrash({ taskIds: deletedTaskIds, update })
      : transact(["sections", "tasks"], "readwrite", (_tx, stores) => update(stores));
  },
  all: () => appDb.all("sections"),
  put: section => appDb.put("sections", section),
  putMany: sections => transact("sections", "readwrite", (_tx, stores) => {
    for (const section of sections) stores.sections.put(section);
  }),
  deleteAndUnassign: (sectionId, updatedAt) => transact(["sections", "tasks"], "readwrite", (_tx, stores) => {
    const request = stores.tasks.index("by-section").openCursor(IDBKeyRange.only(sectionId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { stores.sections.delete(sectionId); return; }
      cursor.update({ ...cursor.value, sectionId: null, updatedAt });
      cursor.continue();
    };
  })
};

const projectDb = {
  all: () => appDb.all("projects"),
  put: project => appDb.put("projects", project),
  putWithTasks: (project, changed, deletedTaskIds = []) => {
    const update = stores => {
      stores.projects.put(project);
      for (const task of changed) stores.tasks.put(task);
    };
    return deletedTaskIds.length ? moveToTrash({ taskIds: deletedTaskIds, update })
      : transact(["projects", "tasks"], "readwrite", (_tx, stores) => update(stores));
  },
  createFromSteps: (sourceProjectId, project, steps) => transact(["projects", "tasks"], "readwrite", (tx, stores) => {
    const sourceRequest = stores.projects.get(sourceProjectId);
    sourceRequest.onsuccess = () => {
      if (!sourceRequest.result || sourceRequest.result.status !== "active") { tx.abort(); return; }
      let remaining = steps.length;
      if (!remaining) { tx.abort(); return; }
      for (const step of steps) {
        const request = stores.tasks.get(step.id);
        request.onsuccess = () => {
          if (!request.result || request.result.projectId !== sourceProjectId) { tx.abort(); return; }
          if (--remaining === 0) {
            stores.projects.add(project);
            for (const moved of steps) stores.tasks.put(moved);
          }
        };
      }
    };
  }),
  convertToTask: (projectId, task, updates, deletedIds, trashSteps) => {
    const convert = stores => {
      stores.tasks.add(task);
      for (const updated of updates) stores.tasks.put(updated);
      stores.projects.delete(projectId);
    };
    if (trashSteps) return moveToTrash({ taskIds: deletedIds, update: (stores, _tx, data) => {
      if (!data.projects.some(project => project.id === projectId && project.status === "active")) {
        throw new Error("Проєкт уже змінено");
      }
      convert(stores);
    } });
    return transact(["projects", "tasks"], "readwrite", (tx, stores) => {
      const request = stores.projects.get(projectId);
      request.onsuccess = () => {
        if (!request.result || request.result.status !== "active") { tx.abort(); return; }
        convert(stores);
        for (const id of deletedIds) stores.tasks.delete(id);
      };
    });
  },
  convertTask: (taskId, project) => transact(["projects", "tasks", "lists", "sections"], "readwrite", (tx, stores) => {
    const request = stores.tasks.get(taskId);
    request.onsuccess = () => {
      const task = request.result;
      if (!task || task.status !== "active" || task.projectId) { tx.abort(); return; }
      const snapshot = task.savedSteps ?? [];
      if (!validSavedProjectContent(task)) { tx.abort(); return; }
      const requests = [stores.lists.getAll(), stores.sections.getAll(), stores.tasks.getAll()];
      let remaining = requests.length;
      for (const item of requests) item.onsuccess = () => {
        if (--remaining) return;
        try {
          const steps = restoredProjectSteps(snapshot, project.id, requests[0].result, requests[1].result, requests[2].result);
          stores.projects.add({ ...project, ...restoredProjectLayout(task) });
          for (const step of steps) stores.tasks.add(step);
          stores.tasks.delete(taskId);
        } catch (_error) { tx.abort(); }
      };
    };
  }),
  convertStep: (taskId, sourceProjectId, project) => transact(["projects", "tasks"], "readwrite", (tx, stores) => {
    const request = stores.tasks.get(taskId);
    request.onsuccess = () => {
      const step = request.result;
      if (!step || step.status !== "active" || step.projectId !== sourceProjectId) { tx.abort(); return; }
      const sourceRequest = stores.projects.get(sourceProjectId);
      sourceRequest.onsuccess = () => {
        if (!sourceRequest.result) { tx.abort(); return; }
        stores.projects.add(project);
        stores.tasks.delete(taskId);
      };
    };
  }),
  undoConvertedStep: (project, step) => transact(["projects", "tasks"], "readwrite", (tx, stores) => {
    const projectRequest = stores.projects.get(project.id);
    projectRequest.onsuccess = () => {
      if (!projectRequest.result || projectRequest.result.updatedAt !== project.updatedAt) { tx.abort(); return; }
      const sourceRequest = stores.projects.get(step.projectId);
      sourceRequest.onsuccess = () => {
        if (!sourceRequest.result) { tx.abort(); return; }
        const tasksRequest = stores.tasks.getAll();
        tasksRequest.onsuccess = () => {
          if (tasksRequest.result.some(task => task.id === step.id || task.projectId === project.id)) { tx.abort(); return; }
          stores.projects.delete(project.id);
          stores.tasks.add(step);
        };
      };
    };
  }),
  putMany: projects => transact("projects", "readwrite", (_tx, stores) => {
    for (const project of projects) stores.projects.put(project);
  }),
  completeManyWithTasks: (projectUpdates, updatedAt, completeTasks) => transact(["projects", "tasks"], "readwrite", (_tx, stores) => {
    const ids = new Set(projectUpdates.map(project => project.id));
    for (const project of projectUpdates) stores.projects.put(project);
    const request = stores.tasks.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const task = cursor.value;
      if (ids.has(task.projectId) && task.status === "active") {
        cursor.update(completeTasks
          ? { ...task, status: "completed", completedAt: updatedAt, updatedAt }
          : { ...task, projectId: null, projectSectionId: null, showOutsideProject: false, projectPosition: null, updatedAt });
      }
      cursor.continue();
    };
  }),
  deleteManyWithTasks: (projectIds, updatedAt, detachTasks) => moveToTrash({ projectIds, detachTasks, deletedAt: updatedAt })
};

function updateWorkflowSettings(changes) {
  return transact("settings", "readwrite", (_tx, stores) => {
    const request = stores.settings.get(WORKFLOW_SETTINGS_ID);
    request.onsuccess = () => {
      const current = request.result;
      const now = new Date().toISOString();
      stores.settings.put({ id: WORKFLOW_SETTINGS_ID, entityVersion: 1, returnOverdueToInbox: false,
        ...current, ...changes, createdAt: current?.createdAt || now, updatedAt: now });
    };
  });
}
const settingsDb = {
  projectOverviewSections: () => appDb.get("settings", PROJECT_OVERVIEW_SECTIONS_ID),
  changeProjectOverviewSections: async transform => {
    let result;
    await transact(["settings", "projects"], "readwrite", (tx, stores) => {
      const layoutRequest = stores.settings.get(PROJECT_OVERVIEW_SECTIONS_ID);
      const projectsRequest = stores.projects.getAll();
      projectsRequest.onsuccess = () => {
        const current = layoutRequest.result;
        const projects = projectsRequest.result;
        const existing = validProjectOverviewSections(current?.sections) ? current.sections : [];
        const updated = transform(existing, projects);
        if (!validProjectOverviewSections(updated.sections)) { tx.abort(); return; }
        const keys = new Set(projects.map(project => project.id));
        const sections = updated.sections.map(section => ({
          ...section, projectIds: section.projectIds.filter(id => keys.has(id))
        }));
        const now = nowIso();
        stores.settings.put({ id: PROJECT_OVERVIEW_SECTIONS_ID, entityVersion: 1,
          sections, createdAt: current?.createdAt ?? now, updatedAt: now });
        updated.projects?.forEach((project, index) => {
          if (project !== projects[index]) stores.projects.put(project);
        });
        result = { sections, projects: updated.projects };
      };
    });
    return result;
  },
  todayLayout: date => appDb.get("settings", dayPlanId(date)),
  migrateTodayLayout: () => transact("settings", "readwrite", (_tx, stores) => {
    const request = stores.settings.get(TODAY_LAYOUT_SETTINGS_ID);
    request.onsuccess = () => {
      const legacy = request.result;
      if (!legacy) return;
      const target = dayPlanId(legacy.date);
      if (isValidTodayLayoutShape(legacy)) {
        const existing = stores.settings.get(target);
        existing.onsuccess = () => {
          if (!existing.result) stores.settings.put({ ...legacy, id: target });
          stores.settings.delete(TODAY_LAYOUT_SETTINGS_ID);
        };
      } else stores.settings.delete(TODAY_LAYOUT_SETTINGS_ID);
    };
  }),
  migrateTodayOrder: () => transact(["settings", "tasks"], "readwrite", (_tx, stores) => {
    const marker = stores.settings.get("day-plan-migration");
    marker.onsuccess = () => {
      if (marker.result) return;
      const date = localDateValue();
      const key = dayPlanId(date);
      const plan = stores.settings.get(key);
      plan.onsuccess = () => {
        const records = stores.tasks.getAll();
        records.onsuccess = () => {
          const now = new Date().toISOString();
          if (!plan.result) {
            const visible = visibleProjectTasks(records.result).filter(task => isTaskDueToday(task, date));
            if (visible.some(task => Number.isSafeInteger(task.todayPosition) && task.todayPosition >= 0)) {
              stores.settings.put({ id: key, entityVersion: 1, date, groups: [],
                items: visible.sort(compareTodayTasks).map(task => ({ type: "task", id: task.id })),
                createdAt: now, updatedAt: now });
            }
          }
          stores.settings.put({ id: "day-plan-migration", entityVersion: 1, createdAt: now, updatedAt: now });
        };
      };
    };
  }),
  changeTodayLayoutAndTasks: (expected, layout, date, taskChanges = []) => {
    const removed = taskChanges.filter(change => change.remove).map(change => change.id);
    const update = (stores, tx) => {
      if (localDateValue() !== currentLocalDate) throw new Error("Настала нова доба");
      if (layout && (layout.date !== date || !isValidDayPlanShape({ ...layout, id: dayPlanId(date) }))) {
        throw new Error("Денне компонування більше не актуальне");
      }
      const key = dayPlanId(date);
      const request = stores.settings.get(key);
      request.onsuccess = () => {
        const current = request.result || null;
        const shape = value => value ? JSON.stringify({ date: value.date, groups: value.groups, items: value.items }) : null;
        if (localDateValue() !== currentLocalDate || shape(current) !== shape(expected)) { tx.abort(); return; }
        if (layout) {
          const now = new Date().toISOString();
          stores.settings.put({ id: key, entityVersion: 1, date,
            groups: layout.groups, items: layout.items, createdAt: current?.createdAt || now, updatedAt: now });
        } else if (current) stores.settings.delete(key);
        for (const change of taskChanges) {
          if (!change.remove) stores.tasks.put(change);
        }
      };
    };
    return removed.length ? moveToTrash({ taskIds: removed, update })
      : transact(["settings", "tasks"], "readwrite", (tx, stores) => update(stores, tx));
  },
  saveTodayLayout: (layout, date) => transact("settings", "readwrite", (tx, stores) => {
    if (localDateValue() !== currentLocalDate) throw new Error("Настала нова доба");
    if (layout && (layout.date !== date || !isValidDayPlanShape({ ...layout, id: dayPlanId(date) }))) {
      throw new Error("Денне компонування більше не актуальне");
    }
    const key = dayPlanId(date);
    const request = stores.settings.get(key);
    request.onsuccess = () => {
      if (localDateValue() !== currentLocalDate) { tx.abort(); return; }
      if (!layout) {
        if (request.result?.date === date) stores.settings.delete(key);
        return;
      }
      const now = new Date().toISOString();
      stores.settings.put({ id: key, entityVersion: 1,
        date, groups: layout.groups, items: layout.items,
        createdAt: request.result?.createdAt || now, updatedAt: now });
    };
  }),
  appearance: async () => {
    const settings = await appDb.get("settings", APPEARANCE_SETTINGS_ID);
    return {
      theme: settings?.theme === "dark" ? "dark" : "light",
      useSystemTheme: settings?.useSystemTheme !== false
    };
  },
  theme: async () => {
    const settings = await appDb.get("settings", APPEARANCE_SETTINGS_ID);
    return settings?.theme === "dark" ? "dark" : "light";
  },
  setTheme: async theme => {
    const diagnosticOp = typeof diagnostics === "undefined" ? null : diagnostics.context();
    const current = await appDb.get("settings", APPEARANCE_SETTINGS_ID);
    const put = diagnosticOp ? diagnostics.bind(diagnosticOp, appDb.put) : appDb.put;
    const now = new Date().toISOString();
    await put("settings", {
      id: APPEARANCE_SETTINGS_ID,
      entityVersion: 1,
      theme: theme === "dark" ? "dark" : "light",
      useSystemTheme: current?.useSystemTheme !== false,
      createdAt: current?.createdAt || now,
      updatedAt: now
    });
  },
  setUseSystemTheme: async useSystemTheme => {
    const diagnosticOp = typeof diagnostics === "undefined" ? null : diagnostics.context();
    const current = await appDb.get("settings", APPEARANCE_SETTINGS_ID);
    const put = diagnosticOp ? diagnostics.bind(diagnosticOp, appDb.put) : appDb.put;
    const now = new Date().toISOString();
    await put("settings", {
      id: APPEARANCE_SETTINGS_ID,
      entityVersion: 1,
      theme: current?.theme === "dark" ? "dark" : "light",
      useSystemTheme: useSystemTheme === true,
      createdAt: current?.createdAt || now,
      updatedAt: now
    });
  },
  todayListId: async () => {
    const settings = await appDb.get("settings", TASK_DEFAULTS_SETTINGS_ID);
    return typeof settings?.todayListId === "string" ? settings.todayListId : null;
  },
  setTodayListId: async listId => {
    const diagnosticOp = typeof diagnostics === "undefined" ? null : diagnostics.context();
    const current = await appDb.get("settings", TASK_DEFAULTS_SETTINGS_ID);
    const put = diagnosticOp ? diagnostics.bind(diagnosticOp, appDb.put) : appDb.put;
    const now = new Date().toISOString();
    await put("settings", {
      id: TASK_DEFAULTS_SETTINGS_ID,
      entityVersion: 1,
      todayListId: typeof listId === "string" ? listId : INBOX_LIST_ID,
      createdAt: current?.createdAt || now,
      updatedAt: now
    });
  },
  returnOverdueToInbox: async () => {
    const settings = await appDb.get("settings", WORKFLOW_SETTINGS_ID);
    return settings?.returnOverdueToInbox === true;
  },
  inboxContinuousAdd: async () => {
    const settings = await appDb.get("settings", WORKFLOW_SETTINGS_ID);
    return settings?.inboxContinuousAdd === true;
  },
  setInboxContinuousAdd: enabled => updateWorkflowSettings({ inboxContinuousAdd: enabled }),
  todayTaskCreationMode: async () => {
    const settings = await appDb.get("settings", WORKFLOW_SETTINGS_ID);
    return TODAY_TASK_CREATION_MODES.includes(settings?.todayTaskCreationMode) ? settings.todayTaskCreationMode : "sun";
  },
  setTodayTaskCreationMode: mode => updateWorkflowSettings({ todayTaskCreationMode: mode }),
  projectPreview: async () => {
    const settings = await appDb.get("settings", WORKFLOW_SETTINGS_ID);
    return settings?.projectPreview === true;
  },
  setProjectPreview: enabled => updateWorkflowSettings({ projectPreview: enabled === true }),
  showCompletedProjects: async () => {
    const settings = await appDb.get("settings", WORKFLOW_SETTINGS_ID);
    return settings?.showCompletedProjects === true;
  },
  setShowCompletedProjects: enabled => updateWorkflowSettings({ showCompletedProjects: enabled === true }),
  setReturnOverdueToInbox: enabled => updateWorkflowSettings({ returnOverdueToInbox: enabled === true }),
  startScreen: async () => {
    const settings = await appDb.get("settings", NAVIGATION_SETTINGS_ID);
    return START_SCREEN_IDS.includes(settings?.startScreen) ? settings.startScreen : "inbox";
  },
  calendarRange: async () => {
    const settings = await appDb.get("settings", CALENDAR_RANGE_SETTINGS_ID);
    return CALENDAR_RANGE_MODES.includes(settings?.mode) ? settings.mode : "month";
  },
  setCalendarRange: async mode => {
    const diagnosticOp = typeof diagnostics === "undefined" ? null : diagnostics.context();
    const current = await appDb.get("settings", CALENDAR_RANGE_SETTINGS_ID);
    const put = diagnosticOp ? diagnostics.bind(diagnosticOp, appDb.put) : appDb.put;
    const now = new Date().toISOString();
    await put("settings", { id: CALENDAR_RANGE_SETTINGS_ID, entityVersion: 1,
      mode: CALENDAR_RANGE_MODES.includes(mode) ? mode : "month",
      createdAt: current?.createdAt || now, updatedAt: now });
  },
  setStartScreen: async startScreen => {
    const diagnosticOp = typeof diagnostics === "undefined" ? null : diagnostics.context();
    const current = await appDb.get("settings", NAVIGATION_SETTINGS_ID);
    const put = diagnosticOp ? diagnostics.bind(diagnosticOp, appDb.put) : appDb.put;
    const now = new Date().toISOString();
    await put("settings", {
      id: NAVIGATION_SETTINGS_ID,
      entityVersion: 1,
      startScreen: START_SCREEN_IDS.includes(startScreen) ? startScreen : "inbox",
      createdAt: current?.createdAt || now,
      updatedAt: now
    });
  },
  backupNaming: async () => {
    const settings = await appDb.get("settings", BACKUP_NAMING_SETTINGS_ID);
    return {
      prefix: typeof settings?.prefix === "string" && settings.prefix.trim() ? settings.prefix : "Dimstasks",
      nextVersion: Number.isSafeInteger(settings?.nextVersion) && settings.nextVersion > 0 ? settings.nextVersion : 1
    };
  },
  setBackupNaming: async (prefix, nextVersion) => {
    const diagnosticOp = typeof diagnostics === "undefined" ? null : diagnostics.context();
    const current = await appDb.get("settings", BACKUP_NAMING_SETTINGS_ID);
    const put = diagnosticOp ? diagnostics.bind(diagnosticOp, appDb.put) : appDb.put;
    const now = new Date().toISOString();
    await put("settings", {
      id: BACKUP_NAMING_SETTINGS_ID,
      entityVersion: 1,
      prefix: typeof prefix === "string" && prefix.trim() ? prefix : "Dimstasks",
      nextVersion: Number.isSafeInteger(nextVersion) && nextVersion > 0 ? nextVersion : 1,
      createdAt: current?.createdAt || now,
      updatedAt: now
    });
  }
};


async function trashTransaction(names, action, readNames = names) {
  let result, failure;
  try {
    await transact(names, "readwrite", (tx, stores) => {
      const data = {};
      let pending = readNames.length;
      for (const name of readNames) {
        const request = stores[name].getAll();
        request.onsuccess = () => {
          data[name] = request.result;
          if (--pending) return;
          try { result = action(data, stores, tx); }
          catch (error) { failure = error; tx.abort(); }
        };
      }
    });
  } catch (error) { throw failure || error; }
  return result;
}

function moveToTrash({ taskIds = [], projectIds = [], detachTasks = false, deletedAt = nowIso(), update }) {
  const selectedTasks = new Set(taskIds);
  const selectedProjects = new Set(projectIds);
  return trashTransaction(STORE_NAMES, (data, stores, tx) => {
    const deletedProjects = data.projects.filter(project => selectedProjects.has(project.id));
    const projectIds = new Set(deletedProjects.map(project => project.id));
    const deletedTasks = data.tasks.filter(task => selectedTasks.has(task.id) || !detachTasks && projectIds.has(task.projectId));
    const removedIds = new Set(deletedTasks.map(task => task.id));
    const plans = data.settings.filter(record => record.id.startsWith("day-plan:") && isValidDayPlanShape(record));
    const overview = data.settings.find(record => record.id === PROJECT_OVERVIEW_SECTIONS_ID);
    const makeEntry = (type, entity, steps = []) => {
      const ids = new Set(type === "project" ? steps.map(step => step.id) : [entity.id]);
      const dayPlacements = plans.flatMap(plan => {
        const groups = plan.groups.filter(group => group.taskIds.some(id => ids.has(id)))
          .map(group => ({ ...group, taskIds: group.taskIds.filter(id => ids.has(id)),
            removed: group.taskIds.every(id => removedIds.has(id)) }));
        const groupIds = new Set(groups.map(group => group.id));
        const items = plan.items.flatMap((item, index) =>
          (item.type === "group" ? groupIds.has(item.id) : ids.has(item.id)) ? [{ ...item, index }] : []);
        return items.length ? [{ date: plan.date, groups, items }] : [];
      });
      const projectSection = type === "project" ? overview?.sections.find(section => section.projectIds.includes(entity.id)) : null;
      const sourceTitle = type === "step" ? data.projects.find(project => project.id === entity.projectId)?.title
        : entity.listId === INBOX_LIST_ID ? "Нові" : data.lists.find(list => list.id === entity.listId)?.title;
      return { id: crypto.randomUUID(), type, entity, steps, sourceTitle: sourceTitle || "",
        createdAt: deletedAt, updatedAt: deletedAt, dayPlacements, overviewSectionId: projectSection?.id ?? null };
    };
    const entries = deletedProjects.map(project => makeEntry("project", project, deletedTasks.filter(task => task.projectId === project.id)));
    for (const task of deletedTasks) {
      if (!projectIds.has(task.projectId)) entries.push(makeEntry(task.projectId ? "step" : "task", task));
    }
    update?.(stores, tx, data);
    for (const entry of entries) stores.trash.add(entry);
    for (const task of deletedTasks) stores.tasks.delete(task.id);
    for (const project of deletedProjects) stores.projects.delete(project.id);
    if (detachTasks) for (const task of data.tasks) {
      if (projectIds.has(task.projectId) && !removedIds.has(task.id)) stores.tasks.put({ ...detachTrashStep(task), updatedAt: deletedAt });
    }
    for (const plan of plans) {
      const groups = plan.groups.map(group => ({ ...group, taskIds: group.taskIds.filter(id => !removedIds.has(id)) }))
        .filter(group => group.taskIds.length);
      const groupIds = new Set(groups.map(group => group.id));
      const items = plan.items.filter(item => item.type === "group" ? groupIds.has(item.id) : !removedIds.has(item.id));
      if (items.length !== plan.items.length || groups.some((group, index) => group.taskIds.length !== plan.groups[index]?.taskIds.length)) {
        if (items.length) stores.settings.put({ ...plan, groups, items, updatedAt: deletedAt });
        else stores.settings.delete(plan.id);
      }
    }
    if (overview?.sections.some(section => section.projectIds.some(id => projectIds.has(id)))) {
      const sections = overview.sections.map(section => ({ ...section, projectIds: section.projectIds.filter(id => !projectIds.has(id)) }));
      stores.settings.put({ ...overview, sections, updatedAt: deletedAt });
    }
    return entries.map(entry => entry.id);
  }, ["tasks", "projects", "settings", "lists"]);
}

function restoreTrashPlacements(entries, data, stores, restoredTasks, projects, { toGroup, recreateGroups }) {
  const now = nowIso();
  const current = new Map(data.settings.map(record => [record.id, record]));
  const visible = visibleProjectTasks([...data.tasks, ...restoredTasks], projects);
  for (const date of new Set(entries.flatMap(entry => entry.dayPlacements.map(placement => placement.date)))) {
    const id = dayPlanId(date);
    const plan = current.get(id);
    const groups = (plan?.groups || []).map(group => ({ ...group, taskIds: [...group.taskIds] }));
    const items = [...(plan?.items || [])];
    const placements = entries.flatMap(entry => entry.dayPlacements.filter(placement => placement.date === date));
    const eligible = new Set(visible.filter(task => isTaskInDayPlan(task, date, localDateValue())).map(task => task.id));
    for (const placement of placements) for (const item of placement.items) {
      const itemToInsert = { type: item.type, id: item.id };
      if (item.type === "group") {
        const original = placement.groups.find(group => group.id === item.id);
        const ids = original.taskIds.filter(id => eligible.has(id));
        if (!ids.length) continue;
        const existing = toGroup && groups.find(group => group.id === item.id);
        if (existing) { existing.taskIds.push(...ids.filter(id => !existing.taskIds.includes(id))); continue; }
        const colorTaken = groups.some(group => group.color === original.color);
        if (toGroup && recreateGroups && original.removed && !colorTaken) {
          const { removed, ...group } = original;
          groups.push({ ...group, taskIds: ids });
        } else {
          for (const taskId of ids.filter(id => !items.some(item => item.type === "task" && item.id === id))) {
            items.push({ type: "task", id: taskId });
          }
          continue;
        }
      }
      if (itemToInsert.type === "task" && !eligible.has(itemToInsert.id)) continue;
      if (!items.some(item => item.type === itemToInsert.type && item.id === itemToInsert.id)) {
        items.splice(Math.min(item.index, items.length), 0, itemToInsert);
      }
    }
    if (items.length) stores.settings.put({ id, date, entityVersion: 1, groups, items,
      createdAt: plan?.createdAt || now, updatedAt: now });
  }
  const overview = current.get(PROJECT_OVERVIEW_SECTIONS_ID);
  const membership = entries.filter(entry => entry.type === "project" && entry.overviewSectionId);
  if (overview && membership.length) {
    const assigned = new Set(overview.sections.flatMap(section => section.projectIds));
    const sections = overview.sections.map(section => ({ ...section, projectIds: [...section.projectIds,
      ...membership.filter(entry => entry.overviewSectionId === section.id && !assigned.has(entry.entity.id)).map(entry => entry.entity.id)] }));
    stores.settings.put({ ...overview, sections, updatedAt: now });
  }
}

const trashDb = {
  restore: (ids, { standalone = false, toGroup = true, recreateGroups = false } = {}) =>
    trashTransaction(STORE_NAMES, (data, stores) => {
      const { entries, restoredProjects, restoredTasks, projects } = planTrashRestore(data, ids, { standalone });
      for (const project of restoredProjects) stores.projects.add(project);
      for (const task of restoredTasks) stores.tasks.add(task);
      restoreTrashPlacements(entries, data, stores, restoredTasks, projects, { toGroup, recreateGroups });
      for (const entry of entries) stores.trash.delete(entry.id);
    }),
  inspect: () => trashTransaction(["settings", "trash"], (data, stores) => {
    const days = trashRetention(data.settings);
    const now = Date.now();
    const entries = data.trash.filter(entry => {
      if (trashExpiresAt(entry, days) > now) return true;
      stores.trash.delete(entry.id);
      return false;
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return { days, entries };
  }),
  remove: ids => transact("trash", "readwrite", (_tx, stores) => {
    for (const id of ids) stores.trash.delete(id);
  }),
  setRetention: (days, confirmedIds = []) => trashTransaction(["settings", "trash"], (data, stores) => {
    if (!TRASH_RETENTION_DAYS.includes(days)) throw new Error("Некоректний строк зберігання");
    const now = Date.now();
    const previous = trashRetention(data.settings);
    const expired = data.trash.filter(entry => trashExpiresAt(entry, previous) <= now);
    const removed = data.trash.filter(entry => trashExpiresAt(entry, previous) > now && trashExpiresAt(entry, days) <= now);
    const confirmed = new Set(confirmedIds);
    if (removed.some(entry => !confirmed.has(entry.id))) return removed.map(entry => entry.id);
    for (const entry of [...expired, ...removed]) stores.trash.delete(entry.id);
    const updatedAt = new Date(now).toISOString();
    const record = data.settings.find(record => record.id === TRASH_RETENTION_ID);
    stores.settings.put({ id: TRASH_RETENTION_ID, entityVersion: 1, days, createdAt: record?.createdAt || updatedAt, updatedAt });
    return [];
  })
};
