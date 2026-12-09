/* Movable panes: every <section class="rr-pane" data-pane="id"> in the dock gets a title bar. Drag the bar onto another
   pane to put it before or after that pane; the bar's buttons move it earlier / later and switch its width between one
   column ("false"), the whole row ("true") and the rest of its row ("rest": beside a one-column pane). The arrangement is
   kept in local storage. */
(function (RR) {
  "use strict";

  const STORE = "rr-layout-v2"; // v2: the selected-piece pane beside the diagram
  const WIDTHS = ["false", "true", "rest"];
  const widthOf = (p) => (WIDTHS.includes(p.dataset.wide) ? p.dataset.wide : "false");

  RR.dock = function (dock) {
    const panes = () => Array.from(dock.querySelectorAll(":scope > .rr-pane"));
    const defaults = panes().map((p) => ({ id: p.dataset.pane, wide: widthOf(p) }));
    let dragged = null;

    function save() {
      try { localStorage.setItem(STORE, JSON.stringify(panes().map((p) => ({ id: p.dataset.pane, wide: widthOf(p) })))); }
      catch (_) { /* private mode */ }
    }

    function apply(layout) {
      const byId = new Map(panes().map((p) => [p.dataset.pane, p]));
      for (const { id, wide } of layout) {
        const p = byId.get(id);
        if (!p) continue;
        p.dataset.wide = WIDTHS.includes(String(wide)) ? String(wide) : "false";
        dock.append(p); // in order
        byId.delete(id);
      }
      for (const p of byId.values()) dock.append(p); // panes added since the layout was saved
      panes().forEach(refreshButtons);
      window.dispatchEvent(new Event("rr-layout"));
    }

    function refreshButtons(p) {
      const list = panes(), i = list.indexOf(p);
      p.querySelector(".rr-pane-earlier").disabled = i === 0;
      p.querySelector(".rr-pane-later").disabled = i === list.length - 1;
      const w = p.querySelector(".rr-pane-wide");
      const next = { false: ["⇤⇥", "Make this pane full width"], true: ["⇥▕", "Make this pane fill the rest of its row (beside a narrow pane)"],
        rest: ["⇥⇤", "Make this pane one column wide"] }[widthOf(p)];
      w.textContent = next[0];
      w.title = next[1];
      w.setAttribute("aria-label", next[1]);
    }

    function moveTo(p, before) {
      if (before === p) return;
      dock.insertBefore(p, before);
      panes().forEach(refreshButtons);
      save();
      window.dispatchEvent(new Event("rr-layout"));
    }

    function clearMarks() { panes().forEach((p) => p.classList.remove("rr-drop-before", "rr-drop-after")); }

    /** Before or after `p`, from where the pointer is: by height for full-width panes, by width otherwise. */
    function after(p, e) {
      const r = p.getBoundingClientRect();
      return p.dataset.wide === "true" ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
    }

    for (const p of panes()) {
      const title = p.querySelector(":scope > h2");
      const id = p.dataset.pane;
      const button = (cls, text, label, onclick) => {
        const b = document.createElement("button");
        Object.assign(b, { type: "button", className: `rr-pane-btn ${cls}`, textContent: text, title: label, onclick });
        b.setAttribute("aria-label", label);
        b.dataset.testid = `${cls}`;
        return b;
      };
      const bar = document.createElement("div");
      bar.className = "rr-pane-bar";
      bar.draggable = true;
      bar.dataset.testid = "rr-pane-bar";
      bar.title = "Drag to move this pane";
      const grip = document.createElement("span");
      grip.className = "rr-grip";
      grip.textContent = "⠿";
      title.replaceWith(bar);
      bar.append(grip, title,
        button("rr-pane-earlier", "◀", "Move this pane earlier", () => { const prev = p.previousElementSibling; if (prev) moveTo(p, prev); }),
        button("rr-pane-later", "▶", "Move this pane later", () => { const next = p.nextElementSibling; if (next) moveTo(p, next.nextElementSibling); }),
        button("rr-pane-wide", "", "", () => { p.dataset.wide = WIDTHS[(WIDTHS.indexOf(widthOf(p)) + 1) % WIDTHS.length]; refreshButtons(p); save(); window.dispatchEvent(new Event("rr-layout")); }));
      bar.addEventListener("dragstart", (e) => {
        if (e.target.closest("button")) { e.preventDefault(); return; }
        dragged = p;
        p.classList.add("rr-dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/x-rr-pane", id);
      });
      bar.addEventListener("dragend", () => { dragged = null; p.classList.remove("rr-dragging"); clearMarks(); });
      p.addEventListener("dragover", (e) => {
        if (!dragged || dragged === p) return;
        e.preventDefault();
        clearMarks();
        p.classList.add(after(p, e) ? "rr-drop-after" : "rr-drop-before");
      });
      p.addEventListener("dragleave", (e) => { if (!p.contains(e.relatedTarget)) p.classList.remove("rr-drop-before", "rr-drop-after"); });
      p.addEventListener("drop", (e) => {
        if (!dragged || dragged === p) return;
        e.preventDefault();
        const target = after(p, e) ? p.nextElementSibling : p;
        clearMarks();
        moveTo(dragged, target);
      });
    }

    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORE)); } catch (_) { saved = null; }
    apply(Array.isArray(saved) ? saved : defaults);

    return {
      reset() { try { localStorage.removeItem(STORE); } catch (_) { /* ignore */ } apply(defaults); },
      order: () => panes().map((p) => p.dataset.pane),
    };
  };
})(window.RR);
