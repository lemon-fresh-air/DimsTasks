function enableHorizontalSwipe(element, { direction, onSwipe, canStart = () => true, canComplete = () => true }) {
  let gesture = null;

  element.addEventListener("pointerdown", event => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0) || !canStart(event)) return;
    gesture = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY };
  });

  window.addEventListener("pointerup", event => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    const requiredDistance = Math.min(96, Math.max(64, innerWidth * .18));
    const movesInDirection = direction === "right" ? dx >= requiredDistance : dx <= -requiredDistance;
    const isClearlyHorizontal = Math.abs(dx) >= Math.abs(dy) * 1.15;
    gesture = null;
    if (movesInDirection && isClearlyHorizontal && canComplete()) onSwipe();
  });

  const cancel = event => {
    if (gesture?.pointerId === event.pointerId) gesture = null;
  };
  window.addEventListener("pointercancel", cancel);
}

function enableKeyboardReorder({ container, items, idOf, selectedIds, reorder }) {
  let pending = Promise.resolve();
  document.addEventListener("keydown", event => {
    if (!matchMedia("(min-width: 760px)").matches || !["ArrowUp", "ArrowDown"].includes(event.key)
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing
      || !container.getClientRects().length || document.querySelector("dialog:modal, #task-editor:not([hidden]), #settings-screen:not([hidden]), #main-menu:not([hidden]), .project-delete-dialog-backdrop:not([hidden])")
      || event.target.closest("input,textarea,select,[contenteditable],dialog,[role='dialog']")) return;
    if (!selectedIds().size) return;
    const direction = event.key;
    event.preventDefault();
    pending = pending.catch(() => {}).then(async () => {
      const selected = selectedIds();
      const ordered = items().filter(item => item.getClientRects().length);
      const moving = ordered.filter(item => selected.has(idOf(item)));
      if (!moving.length) return;
      const first = ordered.indexOf(moving[0]);
      const last = ordered.indexOf(moving.at(-1));
      const neighbor = direction === "ArrowUp"
        ? ordered.slice(0, first).reverse().find(item => !selected.has(idOf(item)))
        : ordered.slice(last + 1).find(item => !selected.has(idOf(item)));
      if (!neighbor) return;
      const remaining = ordered.filter(item => !selected.has(idOf(item)));
      const neighborIndex = remaining.indexOf(neighbor);
      const before = direction === "ArrowUp" ? neighbor : remaining[neighborIndex + 1] || null;
      const positions = new Map(ordered.map(item => [idOf(item), item.getBoundingClientRect().top]));
      let animated = false;
      function animatePositions() {
        if (animated || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        let moved = false;
        for (const item of items()) {
          const top = positions.get(idOf(item));
          if (top === undefined) continue;
          const delta = top - item.getBoundingClientRect().top;
          if (Math.abs(delta) > 1) {
            item.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" });
            moved = true;
          }
        }
        if (moved) animated = true;
      }
      const observer = new MutationObserver(() => animatePositions());
      observer.observe(container, { childList: true, subtree: true });
      try { await reorder({ selectedIds: selected, before, neighbor, moving, remaining, direction }); }
      finally { observer.disconnect(); animatePositions(); }
    });
  });
}

function enableListReordering({ container = els.mainMenuLists, onReorder, isSelectionMode, isSelected, onLongPress, onSelectOnly, getSelectedIds }) {
  let gesture = null;
  const pointerTarget = container === els.mainMenuLists ? container : window;

  function capturePositions() {
    return new Map([...container.querySelectorAll("[data-list-id]")].map(item => [item.dataset.listId, item.getBoundingClientRect().top]));
  }

  function animatePositions(previous) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const item of container.querySelectorAll("[data-list-id]")) {
      const top = previous.get(item.dataset.listId);
      if (top === undefined) continue;
      const delta = top - item.getBoundingClientRect().top;
      if (Math.abs(delta) > 1) item.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }

  function positionPreview(clientX, clientY) {
    gesture.lastX = clientX;
    gesture.lastY = clientY;
    gesture.targetX = clientX - gesture.offsetX;
    gesture.targetY = clientY - gesture.offsetY;
  }

  function renderPreview() {
    if (!gesture?.dragging) return;
    const follow = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : .42;
    gesture.currentX += (gesture.targetX - gesture.currentX) * follow;
    gesture.currentY += (gesture.targetY - gesture.currentY) * follow;
    gesture.preview.style.transform = `translate3d(${gesture.currentX}px,${gesture.currentY}px,0)`;
    gesture.followFrame = requestAnimationFrame(renderPreview);
  }

  function updateInsertion(clientY) {
    const candidates = [...container.querySelectorAll('[data-list-kind="regular"]')]
      .filter(item => !gesture.selectedIds.has(item.dataset.listId));
    const before = candidates.find(item => clientY < item.getBoundingClientRect().top + item.getBoundingClientRect().height / 2) || null;
    const beforeId = before?.dataset.listId || null;
    if (beforeId === gesture.lastBeforeId) return;
    const previous = capturePositions();
    if (before) before.before(gesture.placeholder); else container.append(gesture.placeholder);
    gesture.lastBeforeId = beforeId;
    gesture.moved = true;
    animatePositions(previous);
  }

  function startDrag(event) {
    clearTimeout(gesture.longPressTimer);
    if (!isSelected(gesture.id)) onSelectOnly(gesture.id);
    gesture.item = container.querySelector(`[data-list-id="${CSS.escape(gesture.id)}"]`);
    if (!gesture.item) return;
    const selectedIds = getSelectedIds();
    const selectedItems = [...container.querySelectorAll('[data-list-kind="regular"]')]
      .filter(item => selectedIds.has(item.dataset.listId));
    const rect = gesture.item.getBoundingClientRect();
    const placeholder = document.createElement("div");
    placeholder.className = "list-drag-placeholder";
    placeholder.style.height = `${selectedItems.reduce((height, item) => height + item.getBoundingClientRect().height, 0) + Math.max(0, selectedItems.length - 1) * 4}px`;
    gesture.item.before(placeholder);
    selectedItems.forEach(item => item.classList.add("drag-source"));
    const preview = document.createElement("div");
    preview.className = "list-drag-preview";
    preview.style.width = `${rect.width}px`;
    const previewItem = gesture.item.cloneNode(true);
    if (selectedIds.size > 1) {
      const count = document.createElement("span");
      count.className = "drag-count";
      count.textContent = selectedIds.size;
      previewItem.append(count);
    }
    preview.append(previewItem);
    document.body.append(preview);
    gesture = {
      ...gesture, item: gesture.item, selectedIds, selectedItems, dragging: true, placeholder, preview, moved: false, lastBeforeId: gesture.id,
      offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
      currentX: rect.left, currentY: rect.top, targetX: rect.left, targetY: rect.top
    };
    container.classList.add("dragging");
    positionPreview(event.clientX, event.clientY);
    gesture.followFrame = requestAnimationFrame(renderPreview);
  }

  container.addEventListener("pointerdown", event => {
    const item = event.target.closest('[data-list-kind="regular"]');
    if (!item || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (container !== els.mainMenuLists) delete container.dataset.suppressListClick;
    gesture = { item, id: item.dataset.listId, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastY: event.clientY, ready: event.pointerType === "mouse", scrolling: false, dragging: false };
    if (container === els.mainMenuLists || event.pointerType !== "mouse") item.setPointerCapture?.(event.pointerId);
    gesture.longPressTimer = setTimeout(() => {
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      gesture.ready = true;
      container.dataset.suppressListClick = gesture.id;
      if (!isSelected(gesture.id)) onLongPress(gesture.id);
      gesture.item = container.querySelector(`[data-list-id="${CSS.escape(gesture.id)}"]`);
      gesture.item?.classList.add("lifted");
    }, 450);
  });

  pointerTarget.addEventListener("pointermove", event => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY);
    if (gesture.dragging) {
      event.preventDefault();
      positionPreview(event.clientX, event.clientY);
      updateInsertion(event.clientY);
      return;
    }
    if (gesture.ready && distance > 6) {
      event.preventDefault();
      container.dataset.suppressListClick = gesture.id;
      startDrag(event);
      return;
    }
    if (isSelectionMode() && isSelected(gesture.id) && distance > 8) {
      event.preventDefault();
      container.dataset.suppressListClick = gesture.id;
      startDrag(event);
      return;
    }
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (gesture.scrolling || (!isSelected(gesture.id) && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8)) {
      event.preventDefault();
      clearTimeout(gesture.longPressTimer);
      gesture.scrolling = true;
      container.dataset.suppressListClick = gesture.id;
      container.scrollBy(0, gesture.lastY - event.clientY);
      gesture.lastY = event.clientY;
      return;
    }
    if (!gesture.ready && distance > 8) clearTimeout(gesture.longPressTimer);
  });

  function finish(event, cancelled = false) {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const finished = gesture;
    gesture = null;
    clearTimeout(finished.longPressTimer);
    finished.item?.classList.remove("lifted");
    if (!finished.dragging) return;
    cancelAnimationFrame(finished.followFrame);
    finished.preview.remove();
    finished.placeholder.remove();
    finished.selectedItems.forEach(item => item.classList.remove("drag-source"));
    container.classList.remove("dragging");
    if (!cancelled && finished.moved) onReorder({ selectedIds: finished.selectedIds, beforeId: finished.lastBeforeId, method: "drag" });
  }

  pointerTarget.addEventListener("pointerup", event => finish(event));
  pointerTarget.addEventListener("pointercancel", event => finish(event, true));
  enableKeyboardReorder({ container,
    items: () => [...container.querySelectorAll('[data-list-kind="regular"]')],
    idOf: item => item.dataset.listId, selectedIds: getSelectedIds,
    reorder: ({ selectedIds, before }) => onReorder({ selectedIds, beforeId: before?.dataset.listId || null, method: "keyboard" }) });
}

function captureRows(dragContainer) {
  return new Map([...dragContainer.children].filter(row => row.dataset.id || row.dataset.groupId)
    .map(row => [row.dataset.groupId ? `group:${row.dataset.groupId}` : `task:${row.dataset.id}`, row.getBoundingClientRect().top]));
}

function animateRows(previous, dragContainer) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const row of dragContainer.children) {
    const top = previous.get(row.dataset.groupId ? `group:${row.dataset.groupId}` : `task:${row.dataset.id}`);
    if (top === undefined) continue;
    const delta = top - row.getBoundingClientRect().top;
    if (Math.abs(delta) > 1) row.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" });
  }
}

function enableTaskGestures({ container = els.list, onDelete, onAddToday, canAddToday = () => true, isSelectionMode, isSelected, onLongPress, onSelectOnly, getSelectedIds, onReorder, requireSelectionForDrag = false, canDragRow = () => true, sectionDragEnabled = () => false, dayGroupDragEnabled = () => false, swipeOnly = false }) {
  let gesture = null;
  const maxReveal = 112;
  const deleteThreshold = 72;
  const settleDuration = 260;
  const todayDuration = 640;
  const deleteDuration = 340;
  let momentumFrame = null;

  container.addEventListener("pointerdown", event => {
    if (swipeOnly) {
      if (!event.isPrimary || isSelectionMode()) return;
      const previous = event.target.closest(".swipe-row");
      if (previous) delete previous.dataset.swiped;
    }
    if (event.target.closest(".toggle, button:not(.task-open)")) return;
    const card = event.target.closest(".task-card");
    if (!card || !container.contains(card) || event.button > 0) return;
    cancelAnimationFrame(momentumFrame);
    const row = card.closest(".swipe-row");
    if (!row || !row.dataset.id) return;
    gesture = { row, card, dragContainer: row.parentElement, id: row.dataset.id, pointerId: event.pointerId, pointerType: event.pointerType, canDrag: isSelectionMode() && canDragRow(row), startX: event.clientX, startY: event.clientY, lastY: event.clientY, dx: 0, horizontal: false, scrolling: false, longPress: false, dragging: false };
    if (swipeOnly) return;
    if (!gesture.canDrag) row.classList.add("pressing");
    card.setPointerCapture(event.pointerId);
    row.classList.remove("settling");
    if (event.pointerType === "mouse" && gesture.canDrag) {
      gesture.longPress = true;
    }
    gesture.longPressTimer = setTimeout(() => {
      if (!gesture || gesture.pointerId !== event.pointerId || gesture.horizontal || gesture.scrolling) return;
      row.dataset.longPressed = "true";
      if (gesture.canDrag) {
        gesture.longPress = true;
        gesture.row?.classList.add("lifted");
        return;
      }
      gesture.selectionPress = true;
      onLongPress(row.dataset.id);
      gesture.row = container.querySelector(`[data-id="${CSS.escape(gesture.id)}"]`);
      gesture.card = gesture.row?.querySelector(".task-card");
      gesture.dragContainer = gesture.row?.parentElement;
    }, 450);
  });

  for (const type of ["selectstart", "contextmenu"]) {
    document.addEventListener(type, event => {
      if (gesture?.pointerType === "touch" ||
          container.contains(event.target) && event.target instanceof Element && event.target.closest(".task-card")) event.preventDefault();
    });
  }

  function startDrag(event) {
    clearTimeout(gesture.longPressTimer);
    if (!isSelected(gesture.id)) {
      onSelectOnly(gesture.id);
      gesture.row = container.querySelector(`[data-id="${CSS.escape(gesture.id)}"]`);
      gesture.card = gesture.row?.querySelector(".task-card");
      gesture.dragContainer = gesture.row?.parentElement;
      gesture.card?.setPointerCapture(event.pointerId);
    }
    if (!gesture.row || !gesture.dragContainer || !canDragRow(gesture.row)) return;
    const selectedIds = getSelectedIds();
    const sectionDrag = sectionDragEnabled();
    const dayGroupDrag = dayGroupDragEnabled();
    const rows = sectionDrag || dayGroupDrag
      ? [...container.querySelectorAll(".swipe-row[data-id]")].filter(row => selectedIds.has(row.dataset.id) && canDragRow(row) && row.getClientRects().length)
      : [...gesture.dragContainer.children].filter(row => selectedIds.has(row.dataset.id) && canDragRow(row));
    if (!rows.length) return;
    const sourceRect = gesture.row.getBoundingClientRect();
    const totalHeight = rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0);
    const placeholder = document.createElement("li");
    placeholder.className = "drag-placeholder";
    placeholder.style.height = `${totalHeight}px`;
    rows[0].before(placeholder);
    rows.forEach(row => row.classList.add("drag-source"));
    const preview = document.createElement("div");
    preview.className = "drag-preview";
    preview.style.width = `${gesture.dragContainer.getBoundingClientRect().width}px`;
    preview.append(gesture.card.cloneNode(true));
    if (rows.length > 1) {
      const badge = document.createElement("span");
      badge.className = "drag-count";
      badge.textContent = rows.length;
      preview.append(badge);
    }
    document.body.append(preview);
    gesture = {
      ...gesture, dragging: true, sectionDrag, dayGroupDrag, selectedIds, rows, placeholder, preview, moved: false, lastBeforeType: null, lastBeforeId: null,
      offsetX: event.clientX - sourceRect.left, offsetY: event.clientY - sourceRect.top,
      currentX: sourceRect.left, currentY: sourceRect.top, targetX: sourceRect.left, targetY: sourceRect.top
    };
    gesture.dragContainer.classList.add("dragging");
    if (sectionDrag || dayGroupDrag) container.classList.add("dragging");
    positionPreview(event.clientX, event.clientY);
    gesture.followFrame = requestAnimationFrame(renderPreview);
    gesture.scrollFrame = requestAnimationFrame(autoScroll);
  }

  function positionPreview(clientX, clientY) {
    gesture.lastX = clientX;
    gesture.lastY = clientY;
    gesture.targetX = clientX - gesture.offsetX;
    gesture.targetY = clientY - gesture.offsetY;
  }

  function renderPreview() {
    if (!gesture?.dragging) return;
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const follow = reducedMotion ? 1 : .42;
    gesture.currentX += (gesture.targetX - gesture.currentX) * follow;
    gesture.currentY += (gesture.targetY - gesture.currentY) * follow;
    gesture.preview.style.transform = `translate3d(${gesture.currentX}px,${gesture.currentY}px,0)`;
    gesture.followFrame = requestAnimationFrame(renderPreview);
  }

  function updateInsertion(clientY) {
    if (gesture.dayGroupDrag) {
      const placeholder = gesture.placeholder.getBoundingClientRect();
      if (placeholder.height && clientY >= placeholder.top && clientY < placeholder.bottom) return;
      const outer = [...container.children].filter(row => row.dataset.groupId || row.dataset.id && !gesture.selectedIds.has(row.dataset.id));
      const group = outer.find(row => row.dataset.groupId
        && clientY >= row.querySelector(".today-group-heading").getBoundingClientRect().top
        && clientY < row.getBoundingClientRect().bottom);
      const target = group?.querySelector(".today-group-tasks") || container;
      const candidates = group ? [...target.children].filter(row => row.dataset.id && !gesture.selectedIds.has(row.dataset.id)) : outer;
      const before = candidates.find(row => {
        const rect = row.getBoundingClientRect();
        return clientY < (row.dataset.groupId ? rect.bottom : rect.top + rect.height / 2);
      });
      const groupId = group?.dataset.groupId ?? null;
      const beforeId = before?.dataset.groupId ?? before?.dataset.id ?? null;
      const beforeType = before?.dataset.groupId ? "group" : "task";
      if (groupId === gesture.dropGroupId && beforeId === gesture.lastBeforeId && beforeType === gesture.lastBeforeType) return;
      gesture.dropWrapper?.classList.remove("drag-over");
      group?.classList.add("drag-over");
      gesture.dropWrapper = group;
      const previous = target.hidden ? null : captureRows(target);
      if (before) before.before(gesture.placeholder);
      else target.append(gesture.placeholder);
      gesture.dropGroupId = groupId;
      gesture.lastBeforeId = beforeId;
      gesture.lastBeforeType = beforeType;
      gesture.moved = true;
      if (previous) animateRows(previous, target);
      return;
    }
    if (gesture.sectionDrag) {
      const wrappers = [...container.querySelectorAll(":scope > .list-section")];
      const targetWrapper = [...wrappers].reverse().find(wrapper => clientY >= wrapper.querySelector(".list-section-heading").getBoundingClientRect().top) || null;
      const target = targetWrapper?.querySelector(".list-section-tasks") || container;
      const candidates = [...target.children].filter(row => row.dataset.id && !gesture.selectedIds.has(row.dataset.id));
      const before = candidates.find(row => clientY < row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2) || null;
      const beforeId = before?.dataset.id || null;
      const sectionId = targetWrapper?.dataset.sectionId || null;
      if (sectionId === gesture.dropSectionId && beforeId === gesture.lastBeforeId) return;
      gesture.dropWrapper?.classList.remove("drag-over");
      targetWrapper?.classList.add("drag-over");
      gesture.dropWrapper = targetWrapper;
      const previous = target.hidden ? null : captureRows(target);
      if (before) before.before(gesture.placeholder);
      else if (target === container && targetWrapper) targetWrapper.before(gesture.placeholder);
      else if (target === container && wrappers.length) wrappers[0].before(gesture.placeholder);
      else target.append(gesture.placeholder);
      gesture.dropSectionId = sectionId;
      gesture.lastBeforeId = beforeId;
      gesture.moved = true;
      if (previous) animateRows(previous, target);
      return;
    }
    const candidates = [...gesture.dragContainer.children].filter(row => row.dataset.groupId && gesture.dragContainer === container
      || row.dataset.id && canDragRow(row) && !gesture.selectedIds.has(row.dataset.id));
    const before = candidates.find(row => clientY < row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2) || null;
    const beforeType = before?.dataset.groupId ? "group" : before ? "task" : null;
    const beforeId = before?.dataset.groupId || before?.dataset.id || null;
    if (beforeType === gesture.lastBeforeType && beforeId === gesture.lastBeforeId) return;
    const previous = captureRows(gesture.dragContainer);
    if (before) before.before(gesture.placeholder); else gesture.dragContainer.append(gesture.placeholder);
    gesture.lastBeforeType = beforeType;
    gesture.lastBeforeId = beforeId;
    gesture.moved = true;
    animateRows(previous, gesture.dragContainer);
  }

  function autoScroll() {
    if (!gesture?.dragging) return;
    const clientY = gesture.lastY;
    const edge = 72;
    const scrollContainer = container.closest(".project-screen");
    const bounds = scrollContainer?.getBoundingClientRect() || { top: 0, bottom: innerHeight };
    const speed = clientY < bounds.top + edge ? -Math.min(14, (bounds.top + edge - clientY) / 4) : clientY > bounds.bottom - edge ? Math.min(14, (clientY - bounds.bottom + edge) / 4) : 0;
    if (speed) {
      if (scrollContainer) scrollContainer.scrollBy(0, speed);
      else window.scrollBy(0, speed);
      updateInsertion(clientY);
    }
    gesture.scrollFrame = requestAnimationFrame(autoScroll);
  }

  const pointerTarget = swipeOnly ? window : container;
  pointerTarget.addEventListener("pointermove", event => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (swipeOnly && !gesture.horizontal && (isSelectionMode() || Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx))) {
      gesture = null;
      return;
    }
    if (gesture.dragging) {
      event.preventDefault();
      positionPreview(event.clientX, event.clientY);
      updateInsertion(event.clientY);
      return;
    }
    if (gesture.selectionPress) return;
    if (gesture.longPress && Math.hypot(dx, dy) > 6) {
      event.preventDefault();
      startDrag(event);
      return;
    }
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      clearTimeout(gesture.longPressTimer);
      gesture.row?.classList.remove("pressing");
    }
    if (gesture.scrolling || (!gesture.horizontal && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8)) {
      event.preventDefault();
      gesture.scrolling = true;
      gesture.row.dataset.swiped = "true";
      const scrollContainer = container.closest(".project-screen");
      const delta = gesture.lastY - event.clientY;
      if (scrollContainer) scrollContainer.scrollBy(0, delta);
      else window.scrollBy(0, delta);
      const now = performance.now();
      const elapsed = now - (gesture.lastMoveTime || now);
      if (elapsed > 0) gesture.scrollVelocity = Math.max(-2.5, Math.min(2.5, delta / elapsed));
      gesture.lastMoveTime = now;
      gesture.lastY = event.clientY;
      return;
    }
    if (gesture.canDrag || dx > 0 && !canAddToday(gesture.id)) return;
    if (Math.abs(dx) > 8) {
      gesture.horizontal = true;
      gesture.row.dataset.swiped = "true";
    }
    if (!gesture.horizontal) return;
    event.preventDefault();
    gesture.dx = Math.max(-maxReveal, Math.min(maxReveal, dx));
    gesture.row.classList.add("swiping");
    gesture.row.classList.toggle("swiping-today", gesture.dx > 0);
    gesture.card.style.transform = `translateX(${gesture.dx}px)`;
  });

  const finishGesture = event => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.dragging) {
      const finished = gesture;
      gesture = null;
      cancelAnimationFrame(finished.scrollFrame);
      cancelAnimationFrame(finished.followFrame);
      finished.preview.remove();
      finished.placeholder.remove();
      finished.rows.forEach(row => row.classList.remove("drag-source", "lifted"));
       finished.dropWrapper?.classList.remove("drag-over");
      finished.dragContainer.classList.remove("dragging");
      if (finished.sectionDrag || finished.dayGroupDrag) container.classList.remove("dragging");
      finished.row.dataset.swiped = "true";
      if (finished.moved && (!finished.dayGroupDrag || container.contains(finished.row))) onReorder({ method: "drag", beforeType: finished.lastBeforeType, beforeId: finished.lastBeforeId, groupId: finished.dropGroupId ?? null,
        sectionId: finished.sectionDrag ? finished.dropSectionId : null, dayGroupDrop: finished.dayGroupDrag,
        movedIds: finished.sectionDrag || finished.dayGroupDrag ? finished.rows.map(row => row.dataset.id) : null });
      return;
    }
    const { row, card, dx, horizontal, scrolling, longPress, longPressTimer, scrollVelocity } = gesture;
    gesture = null;
    clearTimeout(longPressTimer);
    if (swipeOnly && !horizontal) return;
    row?.classList.remove("lifted", "pressing");
    if (scrolling && Math.abs(scrollVelocity || 0) > .08) {
      const scrollContainer = container.closest(".project-screen");
      let velocity = scrollVelocity;
      let lastTime = performance.now();
      const coast = now => {
        const elapsed = Math.min(now - lastTime, 32);
        lastTime = now;
        if (scrollContainer) scrollContainer.scrollBy(0, velocity * elapsed);
        else window.scrollBy(0, velocity * elapsed);
        velocity *= Math.pow(.94, elapsed / 16);
        if (Math.abs(velocity) > .08) momentumFrame = requestAnimationFrame(coast);
      };
      momentumFrame = requestAnimationFrame(coast);
    }
    if (longPress || scrolling) return;
    if (!isSelectionMode() && horizontal && dx >= deleteThreshold && canAddToday(row.dataset.id)) {
      row.style.setProperty("--swipe-release-start", `${dx}px`);
      row.classList.remove("swiping");
      row.classList.add("adding-today");
      row.dataset.swiped = "true";
      setTimeout(async () => {
        try { await onAddToday(row.dataset.id); }
        finally {
          if (!row.isConnected) return;
          row.classList.remove("adding-today", "swiping-today");
          row.classList.add("settling");
          card.style.transform = "translateX(0)";
          setTimeout(() => row.classList.remove("settling"), settleDuration);
        }
      }, todayDuration);
      return;
    }
    if (!isSelectionMode() && horizontal && dx <= -deleteThreshold) {
      row.style.setProperty("--swipe-release-start", `${dx}px`);
      row.classList.remove("swiping");
      row.classList.add("deleting");
      row.dataset.swiped = "true";
      setTimeout(() => onDelete(row.dataset.id), deleteDuration);
      return;
    }
    row.classList.remove("swiping");
    row.classList.remove("swiping-today");
    row.classList.add("settling");
    card.style.transform = "translateX(0)";
    setTimeout(() => row.classList.remove("settling"), settleDuration);
  };

  const cancelGesture = event => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const { row, card, dragContainer, dropWrapper, sectionDrag, dayGroupDrag, longPressTimer, dragging, preview, placeholder, rows = [], scrollFrame, followFrame } = gesture;
    row?.classList.remove("pressing");
    gesture = null;
    clearTimeout(longPressTimer);
    if (dragging) {
      cancelAnimationFrame(scrollFrame);
      cancelAnimationFrame(followFrame);
      preview.remove();
      placeholder.remove();
      rows.forEach(item => item.classList.remove("drag-source", "lifted"));
      dropWrapper?.classList.remove("drag-over");
      dragContainer.classList.remove("dragging");
      if (sectionDrag || dayGroupDrag) container.classList.remove("dragging");
      return;
    }
    row.classList.remove("swiping");
    row.classList.remove("swiping-today");
    row.classList.add("settling");
    card.style.transform = "translateX(0)";
    setTimeout(() => row.classList.remove("settling"), settleDuration);
  };

  pointerTarget.addEventListener("pointerup", finishGesture);
  pointerTarget.addEventListener("pointercancel", cancelGesture);
  if (swipeOnly) return;
  enableKeyboardReorder({ container,
    items: () => {
      const selected = getSelectedIds();
      const first = [...container.querySelectorAll(".swipe-row[data-id]")].find(row => selected.has(row.dataset.id) && canDragRow(row));
      if (!first) return [];
      if (sectionDragEnabled()) return [...container.querySelectorAll(".swipe-row[data-id], .list-section")]
        .filter(row => row.matches(".list-section") || canDragRow(row));
      return [...first.parentElement.children].filter(row => row.dataset.groupId || row.dataset.id && canDragRow(row));
    },
    idOf: row => row.dataset.groupId ? `group:${row.dataset.groupId}`
      : row.matches(".list-section") ? `section:${row.dataset.sectionId}` : row.dataset.id, selectedIds: getSelectedIds,
    reorder: ({ before, neighbor, moving, remaining, direction }) => {
      let section = neighbor?.matches(".list-section") ? neighbor : neighbor?.closest(".list-section") || null;
      let beforeRow = before;
      if (neighbor?.matches(".list-section")) {
        if (direction === "ArrowUp") {
          const preceding = remaining.slice(0, remaining.indexOf(neighbor)).reverse().find(item => item.matches(".list-section"));
          section = preceding || null;
          beforeRow = container === els.list ? null : remaining.slice(remaining.indexOf(neighbor) + 1).find(item => item.dataset.id) || null;
        } else beforeRow = remaining.slice(remaining.indexOf(neighbor) + 1).find(item => item.dataset.id
          && (container !== els.list || item.closest(".list-section") === neighbor)) || null;
      }
      const group = moving[0].closest(".today-group") || null;
      const beforeInSection = container !== els.list || !section || beforeRow?.closest(".list-section") === section;
      return onReorder({ method: "keyboard", beforeType: beforeRow?.dataset.groupId ? "group" : "task",
        beforeId: beforeInSection ? beforeRow?.dataset.groupId || beforeRow?.dataset.id || null : null,
        groupId: group?.dataset.groupId || null,
        sectionId: section?.dataset.sectionId || null,
        movedIds: sectionDragEnabled() ? moving.map(row => row.dataset.id) : null });
    } });
}

function enableGroupReordering({ container, isSelected, onSelect, onReorder,
  toggleSelector = ".today-group-toggle", groupKey = "groupId", includeTasks = true }) {
  const groupId = item => item?.dataset[groupKey];
  const items = () => [...container.children].filter(item => groupId(item) || includeTasks && item.dataset.id);
  const idOf = item => groupId(item) || item?.dataset.id || null;
  const typeOf = item => groupId(item) ? "group" : item ? "task" : null;
  let gesture = null;
  container.addEventListener("contextmenu", event => {
    if (event.target.closest(toggleSelector)) event.preventDefault();
  });

  function capturePositions() {
    return new Map(items()
      .map(item => [item, item.getBoundingClientRect().top]));
  }

  function animatePositions(previous) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [item, top] of previous) {
      const delta = top - item.getBoundingClientRect().top;
      if (Math.abs(delta) > 1) item.animate(
        [{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }],
        { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" }
      );
    }
  }

  function renderPreview() {
    if (!gesture?.dragging) return;
    const follow = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : .34;
    gesture.currentX += (gesture.targetX - gesture.currentX) * follow;
    gesture.currentY += (gesture.targetY - gesture.currentY) * follow;
    gesture.preview.style.transform = `translate3d(${gesture.currentX}px,${gesture.currentY}px,0)`;
    gesture.followFrame = requestAnimationFrame(renderPreview);
  }
  container.addEventListener("pointerdown", event => {
    const toggle = event.target.closest(toggleSelector);
    if (!toggle || gesture || !event.isPrimary || event.button > 0) return;
    const group = items().find(item => groupId(item) && item.contains(toggle));
    if (!group) return;
    gesture = { id: groupId(group), pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      ready: isSelected(groupId(group)) && toggle.getAttribute("aria-expanded") === "false", dragging: false };
    if (gesture.ready) return;
    gesture.timer = setTimeout(async () => {
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      const id = gesture.id;
      container.dataset.suppressGroupClick = id;
      const pressed = gesture;
      const selected = await onSelect(id);
      if (gesture === pressed) gesture.ready = selected && isSelected(id);
    }, 450);
  });

  function startDrag(event) {
    const source = [...container.children].find(item => groupId(item) === gesture.id);
    if (!source) return;
    const candidates = items();
    const next = candidates[candidates.indexOf(source) + 1];
    const rect = source.getBoundingClientRect();
    container.setPointerCapture(event.pointerId);
    const placeholder = document.createElement(source.tagName);
    placeholder.className = "drag-placeholder";
    placeholder.style.height = `${rect.height}px`;
    source.before(placeholder);
    source.classList.add("drag-source");
    const preview = document.createElement("div");
    preview.className = "drag-preview";
    preview.style.width = `${rect.width}px`;
    preview.append(source.cloneNode(true));
    document.body.append(preview);
    container.classList.add("dragging");
    gesture = { ...gesture, source, placeholder, preview, dragging: true, moved: false, beforeType: typeOf(next), beforeId: idOf(next),
      offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
      currentX: rect.left, currentY: rect.top, targetX: rect.left, targetY: rect.top };
    gesture.followFrame = requestAnimationFrame(renderPreview);
  }

  function updateDrag(event) {
    const g = gesture;
    g.targetX = event.clientX - g.offsetX;
    g.targetY = event.clientY - g.offsetY;
    const candidates = items().filter(item => item !== g.source);
    const before = candidates.find(item => event.clientY < item.getBoundingClientRect().top + item.getBoundingClientRect().height / 2);
    const beforeType = typeOf(before);
    const beforeId = idOf(before);
    if (beforeType !== g.beforeType || beforeId !== g.beforeId) {
      const previous = capturePositions();
      if (before) before.before(g.placeholder); else container.append(g.placeholder);
      g.beforeType = beforeType;
      g.beforeId = beforeId;
      g.moved = true;
      animatePositions(previous);
    }
    const edge = 72;
    if (event.clientY < edge) window.scrollBy(0, -12);
    else if (event.clientY > innerHeight - edge) window.scrollBy(0, 12);
  }

  window.addEventListener("pointermove", event => {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY);
    if (!gesture.ready) { if (distance > 8) clearTimeout(gesture.timer); return; }
    if (!gesture.dragging && distance > 6) startDrag(event);
    if (gesture.dragging) { event.preventDefault(); updateDrag(event); }
  }, { passive: false });

  function finish(event, cancelled = false) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const g = gesture;
    gesture = null;
    clearTimeout(g.timer);
    setTimeout(() => { if (container.dataset.suppressGroupClick === g.id) delete container.dataset.suppressGroupClick; }, 0);
    if (!g.dragging) return;
    cancelAnimationFrame(g.followFrame);
    g.preview.remove();
    g.placeholder.remove();
    g.source.classList.remove("drag-source");
    container.classList.remove("dragging");
    if (!cancelled && g.moved) onReorder(g.beforeType, g.beforeId, g.id, "drag");
  }
  window.addEventListener("pointerup", event => finish(event));
  window.addEventListener("pointercancel", event => finish(event, true));
  container.addEventListener("lostpointercapture", event => {
    if (event.target === container) finish(event, true);
  });
  enableKeyboardReorder({ container, items,
    idOf: item => `${typeOf(item)}:${idOf(item)}`,
    selectedIds: () => new Set(items().filter(item => groupId(item) && isSelected(groupId(item))).map(item => `group:${groupId(item)}`)),
    reorder: ({ before, moving }) => onReorder(typeOf(before), idOf(before), groupId(moving[0]), "keyboard") });
}

function enableProjectCardReorder({ container, isSelectionMode, isSelected, onLongPress, onSelectOnly, getSelectedIds, onReorder, cardSelector = ".project-card", idKey = "projectId", scrollElement = window, requireSelectionForDrag = false, handleSelector = null, insertionSelector = null, groupKey = null, sectionHeadingKey = null, keyboard = true }) {
  let gesture = null;
  let savingSectionDrop = false;
  const shifts = new Map();

  function captureSectionPositions(selectedIds) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return new Map();
    return new Map([...container.children]
      .filter(item => item.dataset[sectionHeadingKey] ||
        item.dataset[idKey] && !item.classList.contains("drag-source") && !selectedIds?.has(item.dataset[idKey]))
      .map(item => [item, item.getBoundingClientRect().top]));
  }

  function animateSectionPositions(previous) {
    for (const animation of shifts.values()) animation.cancel();
    shifts.clear();
    const offsets = [...previous].map(([item, top]) => [item, top - item.getBoundingClientRect().top]);
    for (const [item, offset] of offsets) {
      if (Math.abs(offset) <= 1) continue;
      shifts.set(item, item.animate([
        { transform: `translateY(${offset}px)` }, { transform: "translateY(0)" }
      ], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" }));
    }
  }

  function cleanup(finished) {
    for (const animation of shifts.values()) animation.cancel();
    shifts.clear();
    clearTimeout(finished.longPressTimer);
    cancelAnimationFrame(finished.followFrame);
    cancelAnimationFrame(finished.scrollFrame);
    finished.preview?.remove();
    finished.placeholder?.remove();
    (finished.cards || [finished.card]).forEach(card => card?.classList.remove("drag-source", "lifted"));
    finished.dropHeading?.classList.remove("drag-over");
    container.classList.remove("dragging", "projects-card-section-dragging");
  }

  function updateInsertion(clientY) {
    if (gesture.sectionHeadings.length) {
      const placeholder = gesture.placeholder.getBoundingClientRect();
      if (clientY >= placeholder.top && clientY < placeholder.bottom) return;
      const headings = gesture.sectionHeadings;
      // Use layout positions so in-flight animations do not move the drop thresholds.
      const containerTop = container.getBoundingClientRect().top + container.clientTop;
      const pointerY = clientY - containerTop;
      const heading = headings.findLast(item => pointerY >= item.offsetTop);
      const sectionId = heading?.dataset[sectionHeadingKey] ?? null;
      const candidates = [...container.children].filter(card => card.dataset[idKey]
        && !gesture.selectedIds.has(card.dataset[idKey]) && (card.dataset[groupKey] ?? null) === sectionId);
      const before = candidates.find(card => pointerY < card.offsetTop + card.offsetHeight / 2);
      const beforeId = before?.dataset[idKey] ?? null;
      if (sectionId === gesture.dropSectionId && beforeId === gesture.lastBeforeId) return;
      const previous = captureSectionPositions();
      const nextHeading = headings[heading ? headings.indexOf(heading) + 1 : 0];
      if (before || nextHeading) (before || nextHeading).before(gesture.placeholder);
      else container.append(gesture.placeholder);
      gesture.dropHeading?.classList.remove("drag-over");
      heading?.classList.add("drag-over");
      gesture.dropHeading = heading;
      gesture.dropSectionId = sectionId;
      gesture.lastBeforeId = beforeId;
      gesture.moved = true;
      animateSectionPositions(previous);
      return;
    }
    const candidates = [...container.children].filter(card => card.dataset[idKey] && !gesture.selectedIds.has(card.dataset[idKey])
      && (!groupKey || card.dataset[groupKey] === gesture.card.dataset[groupKey]));
    const before = candidates.find(card => {
      const target = insertionSelector ? card.querySelector(insertionSelector) || card : card;
      const rect = target.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    }) || null;
    const beforeId = before?.dataset[idKey] || null;
    if (beforeId === gesture.lastBeforeId) return;
    if (before) before.before(gesture.placeholder); else {
      const footer = container.querySelector(".project-completed-heading");
      const groupEnd = groupKey && gesture.cards.concat(candidates)
        .reduce((last, card) => last.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING ? card : last);
      if (groupEnd) groupEnd.after(gesture.placeholder);
      else if (footer) footer.before(gesture.placeholder);
      else container.append(gesture.placeholder);
    }
    gesture.lastBeforeId = beforeId;
    gesture.moved = true;
  }

  function renderPreview() {
    if (!gesture?.dragging) return;
    const follow = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : .42;
    gesture.currentX += (gesture.targetX - gesture.currentX) * follow;
    gesture.currentY += (gesture.targetY - gesture.currentY) * follow;
    gesture.preview.style.transform = `translate3d(${gesture.currentX}px,${gesture.currentY}px,0)`;
    gesture.followFrame = requestAnimationFrame(renderPreview);
  }

  function autoScroll() {
    if (!gesture?.dragging) return;
    const edge = 72;
    const speed = gesture.lastY < edge ? -Math.min(14, (edge - gesture.lastY) / 4)
      : gesture.lastY > innerHeight - edge ? Math.min(14, (gesture.lastY - innerHeight + edge) / 4) : 0;
    if (speed) {
      scrollElement.scrollBy(0, speed);
      updateInsertion(gesture.lastY);
    }
    gesture.scrollFrame = requestAnimationFrame(autoScroll);
  }

  function startDrag(event) {
    clearTimeout(gesture.longPressTimer);
    if (!isSelected(gesture.id)) {
      onSelectOnly(gesture.id);
      gesture.card = [...container.children].find(card => card.dataset[idKey] === gesture.id);
    }
    if (!gesture.card) return;
    const sectionHeadings = sectionHeadingKey
      ? [...container.children].filter(heading => heading.dataset[sectionHeadingKey]) : [];
    const selection = getSelectedIds();
    const cards = [...container.children].filter(card => selection.has(card.dataset[idKey])
      && (sectionHeadings.length || !groupKey || card.dataset[groupKey] === gesture.card.dataset[groupKey]));
    const selectedIds = groupKey ? new Set(cards.map(card => card.dataset[idKey])) : selection;
    if (!cards.length) return;
    container.setPointerCapture(event.pointerId);
    const rect = gesture.card.getBoundingClientRect();
    const gap = Number.parseFloat(getComputedStyle(container).rowGap) || 0;
    const totalHeight = cards.reduce((sum, card) => sum + card.getBoundingClientRect().height, 0) + gap * (cards.length - 1);
    const placeholder = document.createElement("div");
    placeholder.className = "project-drag-placeholder";
    placeholder.style.height = `${totalHeight}px`;
    const previous = sectionHeadings.length ? captureSectionPositions(selectedIds) : null;
    cards[0].before(placeholder);
    const preview = document.createElement("div");
    preview.className = "project-drag-preview";
    preview.style.width = `${rect.width}px`;
    preview.append(gesture.card.cloneNode(true));
    if (cards.length > 1) {
      const badge = document.createElement("span");
      badge.className = "drag-count";
      badge.textContent = cards.length;
      preview.append(badge);
    }
    document.body.append(preview);
    cards.forEach(card => card.classList.add("drag-source"));
    gesture = {
      ...gesture, dragging: true, selectedIds, cards, sectionHeadings, placeholder, preview, moved: false, lastBeforeId: gesture.id,
      offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
      currentX: rect.left, currentY: rect.top, targetX: rect.left, targetY: rect.top,
      lastY: event.clientY
    };
    container.classList.add("dragging");
    if (sectionHeadings.length && ![...container.children].some(card => card.dataset[idKey] && !card.dataset[groupKey] && !selectedIds.has(card.dataset[idKey]))) {
      container.classList.add("projects-card-section-dragging");
    }
    if (previous) animateSectionPositions(previous);
    gesture.followFrame = requestAnimationFrame(renderPreview);
    gesture.scrollFrame = requestAnimationFrame(autoScroll);
  }

  container.addEventListener("pointerdown", event => {
    if (handleSelector && !event.target.closest(handleSelector)) return;
    const card = event.target.closest(cardSelector);
    if (savingSectionDrop || gesture?.dragging || !card || event.button > 0) return;
    gesture = { card, id: card.dataset[idKey], pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastY: event.clientY,
      selectionPress: event.pointerType !== "mouse" && !isSelectionMode(),
      ready: (!requireSelectionForDrag && event.pointerType === "mouse") || isSelected(card.dataset[idKey]), scrolling: false, dragging: false };
    const captureTarget = handleSelector ? event.target.closest(handleSelector) : card;
    captureTarget.setPointerCapture?.(event.pointerId);
    gesture.longPressTimer = setTimeout(() => {
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      gesture.ready = !gesture.selectionPress;
      onLongPress(gesture.id);
      if (gesture.selectionPress) gesture.selectedOnPress = true;
      gesture.card = [...container.children].find(card => card.dataset[idKey] === gesture.id);
      if (gesture.card) {
        gesture.card.dataset.longPressed = "true";
        const target = handleSelector ? gesture.card.querySelector(handleSelector) : gesture.card;
        target?.setPointerCapture(event.pointerId);
        if (!gesture.selectionPress) gesture.card.classList.add("lifted");
      }
    }, 450);
  });

  container.addEventListener("pointermove", event => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.selectedOnPress) { event.preventDefault(); return; }
    const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY);
    if (gesture.dragging) {
      event.preventDefault();
      gesture.targetX = event.clientX - gesture.offsetX;
      gesture.targetY = event.clientY - gesture.offsetY;
      gesture.lastY = event.clientY;
      updateInsertion(event.clientY);
      return;
    }
    if (!gesture.selectionPress && (gesture.ready || isSelectionMode()) && distance > 6) {
      event.preventDefault();
      startDrag(event);
      if (gesture.dragging) updateInsertion(event.clientY);
      return;
    }
    if (distance > 8) {
      clearTimeout(gesture.longPressTimer);
      if (event.pointerType !== "mouse" && Math.abs(event.clientY - gesture.startY) > Math.abs(event.clientX - gesture.startX)) {
        event.preventDefault();
        gesture.scrolling = true;
        gesture.card.dataset.dragged = "true";
        scrollElement.scrollBy(0, gesture.lastY - event.clientY);
        gesture.lastY = event.clientY;
      }
    }
  });

  container.addEventListener("pointerup", async event => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const finished = gesture;
    gesture = null;
    if (!finished.dragging) {
      clearTimeout(finished.longPressTimer);
      finished.card?.classList.remove("lifted");
      return;
    }
    const { selectedIds, lastBeforeId: beforeId, moved } = finished;
    if (moved && finished.sectionHeadings.length) {
      savingSectionDrop = true;
      cancelAnimationFrame(finished.followFrame);
      cancelAnimationFrame(finished.scrollFrame);
      finished.preview.remove();
      try {
        await onReorder({ selectedIds, beforeId, method: "drag", sectionId: finished.dropSectionId });
      } finally {
        const previous = captureSectionPositions();
        cleanup(finished);
        animateSectionPositions(previous);
        savingSectionDrop = false;
      }
      return;
    }
    cleanup(finished);
    if (moved) onReorder({ selectedIds, beforeId, method: "drag", sectionId: finished.dropSectionId });
  });

  function cancelGesture(event) {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const finished = gesture;
    gesture = null;
    cleanup(finished);
  }

  container.addEventListener("pointercancel", cancelGesture);
  container.addEventListener("lostpointercapture", event => {
    if (event.target === container) cancelGesture(event);
  });
  if (!keyboard) return;
  enableKeyboardReorder({ container,
    items: () => {
      const cards = [...container.children].filter(card => card.matches(cardSelector) && card.dataset[idKey]);
      if (!groupKey) return cards;
      const selected = getSelectedIds();
      const groups = new Set(cards.filter(card => selected.has(card.dataset[idKey])).map(card => card.dataset[groupKey]));
      return groups.size === 1 ? cards.filter(card => groups.has(card.dataset[groupKey])) : [];
    },
    idOf: card => card.dataset[idKey], selectedIds: getSelectedIds,
    reorder: ({ selectedIds, before }) => onReorder({ selectedIds, beforeId: before?.dataset[idKey] || null, method: "keyboard" }) });
}
