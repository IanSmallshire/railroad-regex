/* Regex Railroad: the diagram (SVG), the selected-piece pane, the output panes and building from examples.
   Each top-level piece has a section colour, shared by the strip under it in the diagram, its part of the regex and
   the characters it matched in the examples. */
(function (RR) {
  "use strict";

  const SVGNS = "http://www.w3.org/2000/svg";
  const BOX_H = 30, GAP = 30, PAD = 12, ARC = 10, VGAP = 14, LOOP = 14, BYPASS = 14, MARGIN = 24;
  const STORE = "rr-pattern-v1";

  // --- small helpers -----------------------------------------------------------------------------
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "dataset") Object.assign(e.dataset, v);
      else if (k in e && typeof v !== "string") e[k] = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : String(c));
    return e;
  }
  function s(tag, attrs, ...kids) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined) continue;
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
    }
    for (const c of kids) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return e;
  }
  const canvas = document.createElement("canvas").getContext("2d");
  function textWidth(text, font) { canvas.font = font; return canvas.measureText(text).width; }
  const MONO = "13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  const SANS = "11px system-ui, sans-serif";

  // --- state -------------------------------------------------------------------------------------
  let pattern = load();
  let selected = null;           // id of the piece being edited
  let range = [];                // ids of a run of pieces picked with Shift+click (2 or more), for grouping
  const isSelected = (id) => id === selected || range.includes(id);
  const undo = [], redo = [];
  let lastKey = null, lastAt = 0;

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE));
      if (saved && Array.isArray(saved.items)) { RR.syncIds(saved); return saved; }
    } catch (_) { /* start fresh */ }
    return RR.presets["Your example: loc-abc-wxyz"]();
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(pattern)); } catch (_) { /* private mode */ } }

  /** Change the pattern. Edits with the same key in quick succession (typing) are one undo step. */
  function change(fn, key) {
    const now = Date.now();
    if (!(key && key === lastKey && now - lastAt < 1500)) { undo.push(JSON.stringify(pattern)); redo.length = 0; }
    lastKey = key || null; lastAt = now;
    fn();
    save();
    render();
  }
  function restore(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(pattern));
    pattern = JSON.parse(from.pop());
    lastKey = null;
    if (selected && !RR.find(pattern.items, selected)) selected = null;
    range = [];
    save();
    render();
    openEditor();
  }

  // --- layout --------------------------------------------------------------------------------
  // Each layout: { w, up, down, render(layers, x, y) } where y is the track line, up/down the room above/below it.

  function line(L, x1, y, x2) { L.lines.append(s("path", { d: `M${x1} ${y}H${x2}`, class: "rr-track" })); }

  function plus(L, x, y, list, index) {
    const g = s("g", { class: "rr-plus", transform: `translate(${x} ${y})`, role: "button", tabindex: "0",
      "aria-label": "Add a piece here", "data-testid": "rr-plus",
      onclick: (e) => { e.stopPropagation(); openInsertMenu(list, index, g); },
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInsertMenu(list, index, g); } } },
    s("circle", { r: 8 }), s("path", { d: "M-4 0H4M0 -4V4" }));
    L.plus.append(g);
  }

  const WRAP_RET = 40;   // between the rows of a wrapped sequence: the line back to the left runs through the middle
  const MIN_ROOM = 400;  // a sequence with less room than this is not wrapped (rows that narrow are harder to read than panning)

  /** Pieces one after another. Wider than `room` (when given), they wrap into rows inside it: the track runs down from
      the end of a row, back to the left and into the next row. After the last row it climbs the right-hand side back
      to the first row's level, so it leaves where a sequence on one line would; or, with `drop`, where nothing needs
      it back at that level, it leaves from the last row (`exitDy` below where it came in), straight on to what follows.
      A piece that itself leaves lower ends its row. */
  function layoutSeq(items, room, drop) {
    const one = items.length === 1; // one piece: nothing to wrap here, but the piece itself may wrap inside
    const inner = room === undefined || room < MIN_ROOM ? undefined : one ? room : room - 6 * ARC;
    const parts = items.map((n) => layoutNode(n, inner === undefined ? undefined : inner - 2 * GAP, one ? drop : true));
    if (!parts.length) {
      const w = GAP * 1.4;
      return { w, up: 10, down: 10, render(L, x, y) { line(L, x, y, x + w); plus(L, x + w / 2, y, items, 0); } };
    }
    const w = GAP + parts.reduce((t, p) => t + p.w + GAP, 0);
    if (inner === undefined || one || w <= room) return {
      w, up: Math.max(...parts.map((p) => p.up)), down: Math.max(...parts.map((p) => p.down)),
      exitDy: one ? parts[0].exitDy || 0 : 0,
      render(L, x, y) {
        let cx = x;
        line(L, cx, y, cx + GAP); plus(L, cx + GAP / 2, y, items, 0); cx += GAP;
        parts.forEach((p, i) => {
          p.render(L, cx, y); cx += p.w;
          const ey = y + (p.exitDy || 0);
          line(L, cx, ey, cx + GAP); plus(L, cx + GAP / 2, ey, items, i + 1); cx += GAP;
        });
      },
    };
    // wrapped: each row's width, room above and below, how far below the first row its track runs, and how much lower
    // it leaves (when its last piece leaves lower)
    const lay = [];
    for (const [from, to] of rows(parts, inner)) {
      const ps = parts.slice(from, to), prev = lay[lay.length - 1];
      const row = { from, to, w: GAP + ps.reduce((t, p) => t + p.w + GAP, 0), up: Math.max(10, ...ps.map((p) => p.up)),
        down: Math.max(10, ...ps.map((p) => p.down)), exit: ps[ps.length - 1].exitDy || 0 };
      row.dy = prev ? prev.dy + prev.down + WRAP_RET + row.up : 0;
      lay.push(row);
    }
    const last = lay[lay.length - 1];
    const maxW = Math.max(...lay.map((r) => r.w));
    const W = maxW + (drop ? 4 : 6) * ARC;
    return {
      w: W, up: lay[0].up, down: last.dy + last.down, wrapped: lay.length, exitDy: drop ? last.dy + last.exit : 0,
      render(L, x, y) {
        const xs = x + 3 * ARC, xl = x + ARC, xr = xs + maxW + 2 * ARC; // rows start at xs; back left along xl; up along xr
        line(L, x, y, xs);
        lay.forEach((row, r) => {
          const ry = y + row.dy;
          let cx = xs, ey = ry;
          line(L, cx, ry, cx + GAP);
          if (r === 0) plus(L, cx + GAP / 2, ry, items, 0);
          cx += GAP;
          for (let i = row.from; i < row.to; i++) {
            parts[i].render(L, cx, ry); cx += parts[i].w;
            ey = ry + (parts[i].exitDy || 0);
            line(L, cx, ey, cx + GAP); plus(L, cx + GAP / 2, ey, items, i + 1); cx += GAP;
          }
          const next = lay[r + 1];
          if (next) {
            const ny = y + next.dy, my = ry + row.down + WRAP_RET / 2;
            L.lines.append(s("path", { class: "rr-track rr-wrap", "data-testid": "rr-inner-wrap",
              d: `M${cx} ${ey}Q${cx + ARC} ${ey} ${cx + ARC} ${ey + ARC}V${my - ARC}Q${cx + ARC} ${my} ${cx} ${my}` +
                 `H${xl + ARC}Q${xl} ${my} ${xl} ${my + ARC}V${ny - ARC}Q${xl} ${ny} ${xl + ARC} ${ny}H${xs}` }));
            const mx = (cx + xl) / 2;
            L.lines.append(s("path", { class: "rr-arrowhead", d: `M${mx + 4} ${my - 4}L${mx - 2} ${my}L${mx + 4} ${my + 4}` }));
          } else if (drop) {
            line(L, cx, ey, x + W); // straight on from the last row
          } else {
            // the last row: along to the right-hand side and up it, out at the first row's level
            L.lines.append(s("path", { class: "rr-track rr-wrap", "data-testid": "rr-inner-rise",
              d: `M${cx} ${ey}H${xr - ARC}Q${xr} ${ey} ${xr} ${ey - ARC}V${y + ARC}Q${xr} ${y} ${xr + ARC} ${y}H${x + W}` }));
            const my = (y + ey) / 2;
            L.lines.append(s("path", { class: "rr-arrowhead", d: `M${xr - 4} ${my + 3}L${xr} ${my - 3}L${xr + 4} ${my + 3}` }));
          }
        });
      },
    };
  }

  // per render: capture numbers, and the groups a "same text again" piece points at
  let nums = new Map(), linked = new Set();
  const refLabel = (n) => {
    const g = RR.refTarget(pattern, n);
    return !g ? "same as (removed group)" : g.name ? `same as ${g.name}` : `same as group ${nums.get(g.id) || "?"}`;
  };

  function boxLabel(n) {
    if (n.type === "edge") return (RR.EDGES[n.at] || RR.EDGES.start)[2];
    if (n.type === "ref") return refLabel(n);
    if (n.type === "text") {
      if (!n.text) return "empty";
      if (RR.isCodePiece(n)) { const c = RR.charInfo(n.text); return `${c.shown} ${c.code}`; }
      // characters that cannot be seen are shown by name: a⟨NBSP⟩b
      return Array.from(n.text).map((c) => (c === " " ? "␣" : RR.isSpecial(c) && RR.charInfo(c).shown === "?" ? `⟨${RR.charInfo(c).code}⟩`
        : RR.isSpecial(c) && RR.charInfo(c).shown !== c ? `⟨${RR.charInfo(c).shown}⟩` : c)).join("");
    }
    if (n.type === "any") return "any character";
    if (n.type === "raw") return ({ "\\b": "word edge \\b", "\\B": "not word edge \\B", "^": "start ^", "$": "end $" })[n.re] || n.re || "empty";
    const parts = [];
    let extra = Array.from(new Set(Array.from(n.extra || ""))).join("");
    const WHITE = " \t\n\r\f\v";
    if (Array.from(WHITE).every((c) => extra.includes(c))) { parts.push("space"); extra = Array.from(extra).filter((c) => !WHITE.includes(c)).join(""); }
    if (n.lower) parts.push("a–z");
    if (n.upper) parts.push("A–Z");
    if (n.digits) parts.push("0–9");
    const shown = RR.spans(extra).map((x) => (x.ch ? ({ " ": "␣", "\t": "⇥", "\n": "↵", "\r": "␍" })[x.ch] || x.ch : `${x.from}–${x.to}`));
    const ranges = shown.filter((x) => x.length > 1 && x.includes("–")), single = shown.filter((x) => !(x.length > 1 && x.includes("–")));
    parts.push(...ranges);
    if (single.length) parts.push(single.join(""));
    const label = parts.length ? parts.join(" ") : n.not ? "anything" : "nothing";
    return n.not ? `not ${label}` : label;
  }

  const HEX = ["a", "b", "c", "d", "e", "f"];

  function layoutBox(n) {
    const label = boxLabel(n);
    const mono = n.type === "text" || n.type === "raw" || (n.type === "chars" && !n.lower && !n.upper && !n.digits && !n.not);
    const w = Math.max(40, textWidth(label, mono ? MONO : "13px system-ui, sans-serif") + PAD * 2);
    return {
      w, up: BOX_H / 2, down: BOX_H / 2,
      render(L, x, y) {
        const broken = n.type === "ref" && !RR.refTarget(pattern, n);
        const letters = n.type === "chars" && (n.lower || n.upper || /[A-Za-z]/.test(n.extra)); // hex a–f counts as letters
        const kind = n.type !== "chars" || n.not ? "" : letters && n.digits ? " rr-chars-mixed" : n.digits ? " rr-chars-digits" : letters ? " rr-chars-letters" : "";
        const cls = `rr-node rr-${n.type}${kind}${n.not ? " rr-not" : ""}${isSelected(n.id) ? " rr-selected" : ""}${n.type === "text" && !n.text ? " rr-empty" : ""}${RR.isCodePiece(n) ? " rr-code" : ""}${broken ? " rr-broken" : ""}`;
        if (n.type === "ref") L.refs.push({ n, x, y, w });
        const g = s("g", { class: cls, "data-id": n.id, "data-testid": "rr-node", "data-type": n.type, role: "button", tabindex: "0",
          onclick: (e) => { e.stopPropagation(); select(n.id, e.shiftKey); },
          onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); select(n.id); } } },
        s("title", {}, RR.describeNode(n)),
        s("rect", { x, y: y - BOX_H / 2, width: w, height: BOX_H, rx: n.type === "text" || n.type === "edge" ? BOX_H / 2 : 5 }),
        s("text", { x: x + w / 2, y: y + 4.5, class: mono ? "rr-mono" : "" }, label));
        L.shapes.append(g);
      },
    };
  }

  const XW = 24; // room for a branch's red ×

  /** Remove one option (branch) of a choice, asking first when it holds more than one piece; removing the last one
      removes the choice. */
  function removeOption(choice, list, after) {
    if (choice.options.indexOf(list) < 0) return;
    let count = 0;
    RR.walk(list, () => { count++; });
    const remove = () => {
      const i = choice.options.indexOf(list);
      if (i < 0) return;
      change(() => {
        choice.options.splice(i, 1);
        if (!choice.options.length) { const at = RR.find(pattern.items, choice.id); if (at) at.list.splice(at.index, 1); }
      });
      if (selected && !RR.find(pattern.items, selected)) select(null);
      if (after) after();
    };
    if (count > 1) ask(`Remove this option and its ${count} pieces?`, RR.describe(list), "Remove", remove);
    else remove();
  }

  /** An in-page yes / no question (a modal <dialog>): Escape, the backdrop or Keep says no. */
  function ask(question, detail, yes, onYes) {
    const back = document.activeElement;
    let done = false;
    // the answer acts at once (the dialog's own close event comes a moment later)
    const finish = (ok) => {
      if (done) return;
      done = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      if (back && back.isConnected) back.focus();
      if (ok) onYes();
    };
    const dialog = h("dialog", { class: "rr-ask", "data-testid": "rr-ask", "aria-labelledby": "rr-ask-q" },
      h("p", { id: "rr-ask-q", class: "rr-ask-q" }, question),
      detail ? h("p", { class: "rr-ask-detail", "data-testid": "rr-ask-detail" }, detail) : null,
      h("div", { class: "rr-ask-buttons" },
        h("button", { type: "button", "data-testid": "rr-ask-no", onclick: () => finish(false) }, "Keep"),
        h("button", { type: "button", class: "rr-ask-yes", "data-testid": "rr-ask-yes", onclick: () => finish(true) }, yes)));
    dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(false); });   // a click on the backdrop
    dialog.addEventListener("close", () => finish(false));                                 // Escape
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector("[data-testid=rr-ask-no]").focus();
  }

  /** A red × at (x, y) that removes an option of a choice. */
  function removeOptionButton(L, x, y, choice, list, empty) {
    const label = empty ? "Remove this empty option (then the choice can no longer be left out)" : "Remove this whole option";
    L.plus.append(s("g", { class: `rr-remove-option${empty ? " rr-remove-empty" : ""}`, transform: `translate(${x} ${y})`, role: "button", tabindex: "0",
      "aria-label": label, "data-testid": empty ? "rr-remove-empty" : "rr-remove-branch",
      onclick: (e) => { e.stopPropagation(); removeOption(choice, list); },
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); removeOption(choice, list); } } },
    s("title", {}, label), s("circle", { r: 8 }), s("path", { d: "M-3.5 -3.5L3.5 3.5M3.5 -3.5L-3.5 3.5" })));
  }

  /** An option with nothing in it (the choice can be left out): a + to fill it and a red × to remove it. */
  function layoutEmptyOption(choice, list) {
    const w = GAP * 1.4 + 26;
    return {
      w, up: 10, down: 10, empty: true,
      render(L, x, y) {
        line(L, x, y, x + w);
        plus(L, x + GAP * 0.7, y, list, 0);
        removeOptionButton(L, x + w - 13, y, choice, list, true);
      },
    };
  }

  function layoutChoice(n, room) {
    const branchRoom = room === undefined ? undefined : room - 4 * ARC - XW;
    const branches = n.options.map((o) => (o.length ? layoutSeq(o, branchRoom) : layoutEmptyOption(n, o)));
    const addW = textWidth("+ option", SANS) + PAD * 2;
    const add = { w: addW, up: 10, down: 10 };
    const editW = 40, tabW = textWidth("one of ▾", "600 11px system-ui, sans-serif") + 8;
    // options another option covers get a "!" after them: worked out on every drawing, so after any change inside
    const covered = new Map(RR.coveredOptions(n).map((c) => [c.index, c]));
    const MW = covered.size ? 24 : 0;
    const W = Math.max(addW, tabW + editW + 12 - 2 * ARC, ...branches.map((b) => b.w + MW + (b.empty ? 0 : XW))); // filled branches get a red × at their end
    const offsets = [0];
    for (let i = 1; i < branches.length; i++) offsets.push(offsets[i - 1] + branches[i - 1].down + VGAP + branches[i].up);
    const last = branches[branches.length - 1];
    const addOff = (branches.length ? offsets[offsets.length - 1] + last.down : 0) + VGAP + add.up;
    const w = W + ARC * 4;
    const up = (branches.length ? branches[0].up : 10) + 18; // room for the "one of" tab
    const down = addOff + add.down + 6;
    return {
      w, up, down,
      render(L, x, y) {
        const sel = isSelected(n.id) ? " rr-selected" : "";
        const frame = s("g", { class: `rr-choice${sel}`, "data-id": n.id, "data-testid": "rr-choice", role: "button", tabindex: "0",
          onclick: (e) => { e.stopPropagation(); select(n.id, e.shiftKey); },
          onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); select(n.id); } } },
        s("rect", { x: x + ARC - 4, y: y - up + 2, width: w - 2 * ARC + 8, height: up + down - 2, rx: 8, class: "rr-choice-frame" }),
        s("text", { x: x + ARC + 4, y: y - up + 13, class: "rr-choice-tab" }, "one of ▾"));
        L.frames.append(frame);
        // top right: "edit ▾", a menu of what can be done with the whole choice
        const ex = x + w - ARC + 4 - editW - 4, ey = y - up + 4;
        const open = (e) => { e.stopPropagation(); openChoiceMenu(n, e.currentTarget); };
        L.plus.append(s("g", { class: "rr-choice-edit", role: "button", tabindex: "0", "aria-label": "Edit this one of", "data-testid": "rr-choice-edit",
          onclick: open, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(e); } } },
        s("rect", { x: ex, y: ey, width: editW, height: 14, rx: 7 }), s("text", { x: ex + editW / 2, y: ey + 10.5 }, "edit ▾")));
        const right = x + w;
        branches.forEach((b, i) => {
          const yi = y + offsets[i];
          if (i === 0) line(L, x, y, x + 2 * ARC);
          else L.lines.append(s("path", { class: "rr-track", d: `M${x} ${y}Q${x + ARC} ${y} ${x + ARC} ${y + ARC}V${yi - ARC}Q${x + ARC} ${yi} ${x + 2 * ARC} ${yi}` }));
          b.render(L, x + 2 * ARC, yi);
          line(L, x + 2 * ARC + b.w, yi, right - 2 * ARC);
          if (!b.empty) removeOptionButton(L, right - 2 * ARC - XW / 2, yi, n, n.options[i], false);
          const cov = covered.get(i);
          if (cov) {
            const mx = x + 2 * ARC + b.w + MW / 2, why = coveredWords(n, cov);
            const open = (e) => { e.stopPropagation(); openCoveredMenu(n, n.options[i], cov, e.currentTarget); };
            L.plus.append(s("g", { class: "rr-covered", transform: `translate(${mx} ${yi})`, role: "button", tabindex: "0",
              "aria-label": why, "data-testid": "rr-covered", "data-option": i,
              onclick: open, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(e); } } },
            s("title", {}, `${why} Click to remove it.`), s("circle", { r: 8 }), s("text", { y: 4 }, "!")));
          }
          if (i === 0) line(L, right - 2 * ARC, y, right);
          else L.lines.append(s("path", { class: "rr-track", d: `M${right - 2 * ARC} ${yi}Q${right - ARC} ${yi} ${right - ARC} ${yi - ARC}V${y + ARC}Q${right - ARC} ${y} ${right} ${y}` }));
        });
        // the grey "add an option" branch
        const ya = y + addOff;
        L.lines.append(s("path", { class: "rr-track rr-ghost", d: `M${x} ${y}Q${x + ARC} ${y} ${x + ARC} ${y + ARC}V${ya - ARC}Q${x + ARC} ${ya} ${x + 2 * ARC} ${ya}H${right - 2 * ARC}Q${right - ARC} ${ya} ${right - ARC} ${ya - ARC}V${y + ARC}Q${right - ARC} ${y} ${right} ${y}` }));
        const ax = x + 2 * ARC + (W - addW) / 2;
        L.plus.append(s("g", { class: "rr-add-option", role: "button", tabindex: "0", "data-testid": "rr-add-option",
          onclick: (e) => { e.stopPropagation(); addOption(n, e.currentTarget); },
          onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); addOption(n, e.currentTarget); } } },
        s("rect", { x: ax, y: ya - 10, width: addW, height: 20, rx: 10 }), s("text", { x: ax + addW / 2, y: ya + 4 }, "+ option")));
      },
    };
  }

  function repeatLabel(min, max) {
    if (max === null) return min === 0 ? "any number of times" : min === 1 ? "once or more" : `${min} or more times`;
    if (min === max) return `${min} times`;
    if (min === 0 && max === 1) return "optional";
    return `${min}–${max} times`;
  }

  /** A group: its pieces on one track inside a frame, so the frame can be made optional or repeated as one. */
  function layoutGroup(n, room, drop) {
    const seq = layoutSeq(n.items, room === undefined ? undefined : room - 2 * ARC, drop);
    const tab = n.look ? `${RR.LOOKS[n.look][1]} ▾` : n.name ? `saved as ${n.name} ▾` : n.capture ? `group ${nums.get(n.id) || "?"} (captured) ▾` : "group ▾";
    const tabW = textWidth(tab, "600 11px system-ui, sans-serif") + 16;
    const nameLabel = n.name ? "rename" : "name";
    const nameW = n.look ? 0 : textWidth(nameLabel, "600 10px system-ui, sans-serif") + 14; // top right: name the group here
    const w = Math.max(seq.w + ARC * 2, n.look ? tabW : tabW + nameW + 8), up = seq.up + 18, down = seq.down + 6;
    return {
      w, up, down, exitDy: seq.exitDy || 0,
      render(L, x, y) {
        const kind = (n.look ? " rr-look" : n.name ? " rr-named" : "") + (linked.has(n.id) ? " rr-linked" : "");
        if (linked.has(n.id)) L.groups.set(n.id, { x: x + 2, top: y - up + 2, bottom: y + down, w: w - 4 });
        const frame = s("g", { class: `rr-choice rr-group${kind}${isSelected(n.id) ? " rr-selected" : ""}`, "data-id": n.id, "data-testid": "rr-group",
          role: "button", tabindex: "0",
          onclick: (e) => { e.stopPropagation(); select(n.id, e.shiftKey); },
          onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); select(n.id); } } },
        s("rect", { x: x + 2, y: y - up + 2, width: w - 4, height: up + down - 2, rx: 8, class: "rr-choice-frame" }),
        s("title", {}, RR.describeNode(n)),
        s("text", { x: x + 8, y: y - up + 13, class: "rr-choice-tab", "data-testid": "rr-group-tab" }, tab));
        L.frames.append(frame);
        if (!n.look) {
          const ex = x + w - 4 - nameW - 3, ey = y - up + 4;
          const open = (e) => { e.stopPropagation(); openNameMenu(n, e.currentTarget); };
          L.plus.append(s("g", { class: "rr-choice-edit rr-group-name-btn", role: "button", tabindex: "0", "data-testid": "rr-group-name-btn",
            "aria-label": n.name ? `Rename this group (saved as ${n.name})` : "Name this group (save what it matches)",
            onclick: open, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(e); } } },
          s("title", {}, n.name ? `Saved as ${n.name}: rename it` : "Name it: save what it matches under a name"),
          s("rect", { x: ex, y: ey, width: nameW, height: 14, rx: 7 }), s("text", { x: ex + nameW / 2, y: ey + 10.5 }, nameLabel)));
        }
        const sx = x + (w - seq.w) / 2;
        line(L, x, y, sx);
        seq.render(L, sx, y);
        line(L, sx + seq.w, y + (seq.exitDy || 0), x + w);
      },
    };
  }

  /** One piece, with its bypass (optional) and loop (repeated). `room`: the most width it should take; groups and
      options inside it wrap to fit. */
  // --- comments (from a verbose regex, or typed in the pane): a few lines in italics over their piece ---------
  const NOTE_FONT = "italic 11px system-ui, sans-serif", NOTE_LH = 13, NOTE_W = 170;

  /** A comment as lines of at most `width` (at least NOTE_W) units: { lines, w }. Each line of the comment starts "# ". */
  function noteLines(text, width) {
    const max = Math.max(NOTE_W, width), lines = [];
    for (const para of String(text).split("\n")) {
      let cur = "#";
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const next = `${cur} ${word}`;
        if (cur !== "#" && textWidth(next, NOTE_FONT) > max) { lines.push(cur); cur = word; } else cur = next;
      }
      lines.push(cur);
    }
    return { lines, w: Math.max(...lines.map((l) => textWidth(l, NOTE_FONT))) };
  }

  function drawNote(L, lines, x, top, anchor, id) {
    L.labels.append(s("text", { class: "rr-note", "data-testid": "rr-note", "data-for": id, "text-anchor": anchor },
      ...lines.map((l, k) => s("tspan", { x, y: top + NOTE_LH * (k + 1) - 2 }, l))));
  }

  /** A piece with its comment over it; the piece is centred if the comment is the wider. */
  function withNote(core, n) {
    const { lines, w: tw } = noteLines(n.note, core.w - 8);
    const label = n.min === 0 && !RR.fixed(n) ? 12 : 0; // an "optional" label stands above its bypass line
    const W = Math.max(core.w, tw + 8), extra = lines.length * NOTE_LH + 6 + label, dx = (W - core.w) / 2;
    return {
      w: W, up: core.up + extra, down: core.down, exitDy: core.exitDy || 0,
      render(L, x, y) {
        if (dx) { line(L, x, y, x + dx); line(L, x + dx + core.w, y + (core.exitDy || 0), x + W); }
        core.render(L, x + dx, y);
        drawNote(L, lines, x + W / 2, y - core.up - extra, "middle", n.id);
      },
    };
  }

  /** `drop`: it may leave lower than it came in (see layoutSeq), if nothing after it needs it level. */
  function layoutNode(n, room, drop) {
    // wrap only what does not fit as it is, from the outside in, so small groups deep inside stay on one line
    const natural = layoutPiece(n);
    const core = room === undefined || natural.w <= room ? natural : layoutPiece(n, room, drop);
    return n.note ? withNote(core, n) : core;
  }

  function layoutPiece(n, room, drop) {
    const check = RR.fixed(n); // a check or an edge is never repeated
    const optional = n.min === 0 && !check;
    const loops = (n.max === null || n.max > 1) && !check;
    const side = optional || loops ? ARC * 2 : 0;
    const innerRoom = room === undefined ? undefined : room - side * 2;
    // a bypass or a loop joins both ends at one level: only a piece with neither may leave lower
    const inner = n.type === "choice" ? layoutChoice(n, innerRoom) : n.type === "group" ? layoutGroup(n, innerRoom, drop && !side) : layoutBox(n);
    const label = (n.min === 1 && n.max === 1) || check ? "" : repeatLabel(n.min, n.max) + (n.lazy && n.min !== n.max ? ", fewest" : "");
    const w = inner.w + side * 2;
    const up = inner.up + (optional ? BYPASS : 0);
    const down = inner.down + (loops ? LOOP + 14 : optional ? 0 : 0);
    return {
      w, up, down, exitDy: side ? 0 : inner.exitDy || 0,
      render(L, x, y) {
        if (side) { line(L, x, y, x + side); line(L, x + w - side, y, x + w); }
        inner.render(L, x + side, y);
        const r = x + w;
        if (optional) {
          const by = y - inner.up - BYPASS + 4;
          L.lines.append(s("path", { class: "rr-track rr-bypass", d: `M${x} ${y}Q${x + ARC} ${y} ${x + ARC} ${y - ARC}V${by + ARC}Q${x + ARC} ${by} ${x + 2 * ARC} ${by}H${r - 2 * ARC}Q${r - ARC} ${by} ${r - ARC} ${by + ARC}V${y - ARC}Q${r - ARC} ${y} ${r} ${y}` }));
          if (!loops) L.labels.append(s("text", { x: x + w / 2, y: by - 4, class: "rr-repeat" }, n.lazy ? "optional, fewest" : "optional"));
        }
        if (loops) {
          const ly = y + inner.down + LOOP;
          L.lines.append(s("path", { class: "rr-track rr-loop",
            d: `M${r - side} ${y}Q${r - ARC} ${y} ${r - ARC} ${y + ARC}V${ly - ARC}Q${r - ARC} ${ly} ${r - 2 * ARC} ${ly}H${x + 2 * ARC}Q${x + ARC} ${ly} ${x + ARC} ${ly - ARC}V${y + ARC}Q${x + ARC} ${y} ${x + side} ${y}` }));
          const mx = x + w / 2; // arrow: the loop runs back to the left
          L.lines.append(s("path", { class: "rr-arrowhead", d: `M${mx + 3} ${ly - 4}L${mx - 3} ${ly}L${mx + 3} ${ly + 4}` }));
          drawRepeat(L, n, x + w / 2, ly + 13, label);
        }
      },
    };
  }

  const REPEAT_FONT = "11px system-ui, sans-serif";

  /** The "4 times" under a loop. A click picks the piece; once picked, each number has − and + beside it, to step it
      here in the diagram (quick clicks are one undo step). */
  function drawRepeat(L, n, cx, y, label) {
    const pick = (e) => { e.stopPropagation(); select(n.id); };
    const steps = isSelected(n.id) && !range.length ? repeatSteps(n) : null;
    if (steps && n.lazy && n.min !== n.max) steps[steps.length - 1] += ", fewest";
    if (!steps) {
      L.labels.append(s("g", { class: "rr-repeat-pick", onclick: pick }, s("title", {}, "Click to pick it, then − / + to change how many times"),
        s("text", { x: cx, y, class: "rr-repeat", "data-testid": "rr-repeat" }, label)));
      return;
    }
    // [text | {value, down, up, key}] laid out in a row, centred on cx
    const BW = 14, GAPW = 3;
    const widths = steps.map((p) => (typeof p === "string" ? textWidth(p, REPEAT_FONT) : textWidth(String(p.value), REPEAT_FONT) + 2 * (BW + GAPW)));
    let at = cx - widths.reduce((a, b) => a + b + 4, -4) / 2;
    const g = s("g", { class: "rr-repeat-steps", "data-testid": "rr-repeat-steps" });
    steps.forEach((p, k) => {
      if (typeof p === "string") {
        g.append(s("text", { x: at + widths[k] / 2, y, class: "rr-repeat" }, p));
      } else {
        const vw = textWidth(String(p.value), REPEAT_FONT);
        const btn = (bx, sign, act, can, testid) => s("g", { class: `rr-step${can ? "" : " rr-step-off"}`, role: "button", tabindex: can ? "0" : "-1",
          "data-testid": testid, "aria-label": `${sign === "+" ? "More" : "Fewer"} (${p.key})`,
          onclick: (e) => { e.stopPropagation(); if (can) change(act, `step-${n.id}`); },
          onkeydown: (e) => { if ((e.key === "Enter" || e.key === " ") && can) { e.preventDefault(); e.stopPropagation(); change(act, `step-${n.id}`); } } },
        s("circle", { cx: bx + BW / 2, cy: y - 4, r: BW / 2 }), s("text", { x: bx + BW / 2, y: y }, sign === "+" ? "+" : "−"));
        g.append(btn(at, "-", p.down, p.canDown, `rr-step-down-${p.key}`));
        g.append(s("text", { x: at + BW + GAPW + vw / 2, y, class: "rr-repeat rr-step-value", "data-testid": `rr-step-value-${p.key}` }, String(p.value)));
        g.append(btn(at + BW + 2 * GAPW + vw, "+", p.up, p.canUp, `rr-step-up-${p.key}`));
      }
      at += widths[k] + 4;
    });
    L.plus.append(g);
  }

  /** The parts of a repeat label with steppers, or null when it has no number to step: "4 times" ->
      [{4}, "times"]; "1–3 times" -> [{1}, "to", {3}, "times"]; "2 or more times" -> [{2}, "or more times"]. */
  function repeatSteps(n) {
    if (RR.fixed(n) || (n.min === 1 && n.max === 1)) return null;
    if (n.max !== null && n.min === n.max) {
      return [{ key: "count", value: n.min, canDown: n.min > 1, canUp: true,
        down: () => { n.min -= 1; n.max = n.min; }, up: () => { n.min += 1; n.max = n.min; } }, "times"];
    }
    if (n.max === null) {
      if (n.min < 1) return null; // any number of times: no number
      return [{ key: "min", value: n.min, canDown: n.min > 1, canUp: true, down: () => { n.min -= 1; }, up: () => { n.min += 1; } }, "or more times"];
    }
    if (n.min === 0 && n.max === 1) return null; // optional
    return [{ key: "min", value: n.min, canDown: n.min > 0, canUp: n.min < n.max, down: () => { n.min -= 1; }, up: () => { n.min += 1; } }, "to",
      { key: "max", value: n.max, canDown: n.max > Math.max(1, n.min), canUp: true, down: () => { n.max -= 1; }, up: () => { n.max += 1; } }, "times"];
  }

  // --- render ------------------------------------------------------------------------------------
  const els = {};

  const MIN_SCALE = 1.15, MAX_SCALE = 1.5; // never smaller than this: long diagrams wrap into rows instead
  const STRIP = 18;                        // room under a row for its section strips
  const RETURN = 64;                       // room between rows: the line back to the left runs through the middle

  /** Top-level pieces in rows that fit `room` (diagram units): [[from, to), ...]. */
  function rows(parts, room) {
    const out = [];
    let from = 0, w = GAP;
    parts.forEach((p, i) => {
      if (i > from && (w + p.w + GAP > room || parts[i - 1].exitDy)) { out.push([from, i]); from = i; w = GAP; } // after one that leaves lower: a new row
      w += p.w + GAP;
    });
    out.push([from, parts.length]);
    return out;
  }

  const LINK = 22; // room above a row for the dotted line from a "same text again" piece back to its group

  function render() {
    const { svg, width, height, lay } = drawDiagram(Math.max(300, els.diagram.clientWidth - 20));
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.max(300, els.diagram.clientWidth - 20) / width)); // use the room there is
    base = { w: width * scale, h: height * scale };                         // its size at 100%; the zoom is on top
    Object.entries({ width: Math.round(base.w * zoom), height: Math.round(base.h * zoom), "data-testid": "rr-diagram", "data-rows": lay.length })
      .forEach(([k, v]) => svg.setAttribute(k, v));
    svg.addEventListener("click", () => select(null));
    els.diagram.replaceChildren(svg);
    els.minimap.replaceChildren(); // drawn again from the new diagram when it is shown
    showZoom();
    updateMap();
    renderOutput();
    refreshEditor();
  }

  /** The diagram as an SVG laid out for `avail` pixels: at the smallest scale (MIN_SCALE) on the page, or at `scale`
      (1 for an export). { svg, width, height, lay }: its size in diagram units and its rows. */
  function drawDiagram(avail, scale) {
    const items = pattern.items;
    nums = RR.numbers(pattern);
    linked = new Set();
    RR.walk(items, (n) => { if (n.type === "ref" && n.to) linked.add(n.to); });
    const hasRef = (n) => { let f = false; RR.walk([n], (m) => { if (m.type === "ref") f = true; }); return f; };
    const startW = 30, endW = 30;
    const x0 = MARGIN, left = x0 + startW;
    const room = avail / (scale || MIN_SCALE) - left - endW - MARGIN; // the track's width per row at the smallest size
    const parts = items.map((n) => layoutNode(n, room - 2 * GAP, true)); // a piece wider than a row wraps inside itself
    const spans = parts.length ? rows(parts, room) : [[0, 0]];
    // comments on the start and the end (^ and $ of a verbose regex): over the first and the last row
    const startNote = pattern.startNote ? noteLines(pattern.startNote, 0).lines : null;
    const endNote = pattern.endNote ? noteLines(pattern.endNote, 0).lines : null;
    const noteH = (ls) => (ls ? ls.length * NOTE_LH + 8 : 0);
    // each row: its width, room above and below, and where its track runs
    let y = MARGIN + 10;
    const lay = spans.map(([from, to], r) => {
      const ps = parts.slice(from, to);
      const w = GAP + ps.reduce((t, p) => t + p.w + GAP, 0);
      const up = Math.max(10, ...ps.map((p) => p.up)) + (items.slice(from, to).some(hasRef) ? LINK : 0) +
        Math.max(r === 0 ? noteH(startNote) : 0, r === spans.length - 1 ? noteH(endNote) : 0);
      const down = Math.max(10, ...ps.map((p) => p.down));
      y += up + (r ? RETURN : 0);
      const row = { from, to, w: parts.length ? w : GAP * 1.4, up, down, y, exit: ps.length ? ps[ps.length - 1].exitDy || 0 : 0 };
      y += down + STRIP;
      return row;
    });
    const width = left + Math.max(...lay.map((r) => r.w)) + endW + MARGIN;
    const height = y + MARGIN - 4;
    const svg = s("svg", { viewBox: `0 0 ${width} ${height}` });
    const L = { frames: s("g"), lines: s("g"), shapes: s("g"), labels: s("g"), plus: s("g"), links: s("g"), refs: [], groups: new Map() };
    svg.append(L.frames, L.lines, L.links, L.shapes, L.labels, L.plus);
    const y0 = lay[0].y;
    L.shapes.append(s("g", { class: "rr-end" }, s("circle", { cx: x0 + 8, cy: y0, r: 7 }), s("text", { x: x0 + 8, y: y0 - 14 }, "start")));
    if (startNote) drawNote(L, startNote, x0, y0 - lay[0].up, "start", "start");
    line(L, x0 + 15, y0, left);
    lay.forEach((row, r) => {
      let cx = left;
      if (!parts.length) { line(L, cx, row.y, cx + row.w); plus(L, cx + row.w / 2, row.y, items, 0); cx += row.w; }
      else {
        line(L, cx, row.y, cx + GAP);
        if (r === 0) plus(L, cx + GAP / 2, row.y, items, 0); // later rows: the + at the end of the row before is this place
        cx += GAP;
        for (let i = row.from; i < row.to; i++) {
          parts[i].render(L, cx, row.y);
          // a strip in each top-level piece's section colour, the same colour as its characters in the matches
          L.frames.append(s("rect", { x: cx + 2, y: row.y + row.down + 8, width: Math.max(4, parts[i].w - 4), height: 4, rx: 2,
            class: `rr-strip rr-sec-${i % RR.SECTION_COLOURS}`, "data-testid": "rr-strip", "data-section": i }));
          cx += parts[i].w;
          const ey = row.y + (parts[i].exitDy || 0);
          line(L, cx, ey, cx + GAP); plus(L, cx + GAP / 2, ey, items, i + 1); cx += GAP;
        }
      }
      const next = lay[r + 1];
      if (next) {
        // down from the end of this row, back to the left, and down into the start of the next
        const xr = cx, xl = left - ARC * 2, ey = row.y + row.exit; // from where the row leaves (lower, after a wrapped group)
        const yr = row.y + row.down + STRIP + (next.y - next.up - row.y - row.down - STRIP) / 2;
        L.lines.append(s("path", { class: "rr-track rr-wrap", "data-testid": "rr-wrap",
          d: `M${xr} ${ey}Q${xr + ARC} ${ey} ${xr + ARC} ${ey + ARC}V${yr - ARC}Q${xr + ARC} ${yr} ${xr} ${yr}` +
             `H${xl + ARC}Q${xl} ${yr} ${xl} ${yr + ARC}V${next.y - ARC}Q${xl} ${next.y} ${xl + ARC} ${next.y}H${left}` }));
        const mx = (xr + xl) / 2; // arrow: the line back runs to the left
        L.lines.append(s("path", { class: "rr-arrowhead", d: `M${mx + 4} ${yr - 4}L${mx - 2} ${yr}L${mx + 4} ${yr + 4}` }));
      } else {
        const ye = row.y + row.exit;
        line(L, cx, ye, cx + endW - 15);
        const xe = cx + endW - 8;
        L.shapes.append(s("g", { class: "rr-end" }, s("circle", { cx: xe, cy: ye, r: 7, class: "rr-end-ring" }),
          s("circle", { cx: xe, cy: ye, r: 3.5 }), s("text", { x: xe, y: ye - 14 }, "end")));
        if (endNote) drawNote(L, endNote, xe + 8, row.y - row.up, "end", "end");
      }
    });
    drawLinks(L, lay);
    return { svg, width, height, lay: lay.map((r) => Object.assign({}, r, { bottom: r.y + r.down + STRIP })) };
  }

  // --- the view: zoom, drag to pan, and a map of the whole diagram ------------------------------------
  let zoom = 1, base = { w: 0, h: 0 };
  const ZOOM_MIN = 0.1, ZOOM_MAX = 4;

  function showZoom() { els.zoomLevel.textContent = `${Math.round(zoom * 100)}%`; }

  /** Zoom to `z`, keeping the point (cx, cy) of the view (its middle if not given) where it is. */
  function setZoom(z, cx, cy) {
    const c = els.diagram, svg = c.querySelector("svg");
    if (!svg) return;
    if (cx === undefined) { cx = c.clientWidth / 2; cy = c.clientHeight / 2; }
    const px = (c.scrollLeft + cx) / zoom, py = (c.scrollTop + cy) / zoom;
    zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    svg.setAttribute("width", Math.round(base.w * zoom));
    svg.setAttribute("height", Math.round(base.h * zoom));
    c.scrollLeft = px * zoom - cx;
    c.scrollTop = py * zoom - cy;
    showZoom();
    updateMap();
  }

  /** The diagram's width in the view (never bigger than 100%): scroll down for the rest; the map shows all of it. */
  function fitZoom() {
    const c = els.diagram;
    setZoom(Math.min(1, (c.clientWidth - 4) / base.w));
    c.scrollLeft = 0;
  }

  /** The map: shown when the diagram does not fit its view; the part in view is outlined. */
  function updateMap() {
    const c = els.diagram, map = els.minimap, svg = c.querySelector("svg");
    const over = !!svg && (c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1);
    map.hidden = !(over && els.mapOn.checked);
    if (map.hidden) return;
    const vb = svg.viewBox.baseVal;
    if (!map.firstChild) {
      const k = Math.min(180 / vb.width, 150 / vb.height);
      const m = svg.cloneNode(true);
      for (const e of [m, ...m.querySelectorAll("*")]) for (const a of ["data-testid", "role", "tabindex", "data-rows"]) e.removeAttribute(a);
      Object.entries({ width: Math.round(vb.width * k), height: Math.round(vb.height * k), "aria-hidden": "true" }).forEach(([a, v]) => m.setAttribute(a, v));
      m.append(s("rect", { class: "rr-minimap-view", "data-testid": "rr-minimap-view" }));
      map.replaceChildren(m);
    }
    const f = vb.width / (base.w * zoom); // diagram units per pixel of the view
    const r = map.querySelector(".rr-minimap-view");
    r.setAttribute("x", c.scrollLeft * f); r.setAttribute("y", c.scrollTop * f);
    r.setAttribute("width", Math.min(vb.width, c.clientWidth * f)); r.setAttribute("height", Math.min(vb.height, c.clientHeight * f));
  }

  function initView() {
    const c = els.diagram;
    els.zoomIn.addEventListener("click", () => setZoom(zoom * 1.25));
    els.zoomOut.addEventListener("click", () => setZoom(zoom / 1.25));
    els.zoomFit.addEventListener("click", fitZoom);
    els.zoomReset.addEventListener("click", () => setZoom(1));
    els.mapOn.addEventListener("change", () => updateMap());
    // a menu sits on the page: when the diagram moves under it, it follows (or closes)
    c.addEventListener("scroll", () => { followMenu(); updateMap(); }, { passive: true });
    // right-click (or the menu key) on a piece or a frame: what can be done with it
    c.addEventListener("contextmenu", (e) => {
      const el = e.target.closest && e.target.closest("[data-id]");
      if (!el || !c.contains(el)) return; // the background: the browser's own menu
      e.preventDefault();
      const b = el.getBoundingClientRect();
      const keyed = e.clientX === 0 && e.clientY === 0;
      openContextMenu(el.dataset.id, keyed ? b : { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY - 6 });
    });
    // Ctrl+wheel (and a trackpad pinch) zooms around the pointer
    c.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const b = c.getBoundingClientRect();
      setZoom(zoom * Math.exp(-e.deltaY * 0.0015), e.clientX - b.left, e.clientY - b.top);
    }, { passive: false });
    // drag with the mouse to pan; a press that does not move is still a click
    c.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.pointerType !== "mouse") return;
      const x0 = e.clientX, y0 = e.clientY, sl = c.scrollLeft, st = c.scrollTop;
      let panning = false;
      const move = (ev) => {
        const dx = ev.clientX - x0, dy = ev.clientY - y0;
        if (!panning && Math.hypot(dx, dy) < 5) return;
        if (!panning) { panning = true; c.setPointerCapture(e.pointerId); c.classList.add("rr-panning"); closeMenu(); }
        c.scrollLeft = sl - dx; c.scrollTop = st - dy;
      };
      const up = () => {
        c.removeEventListener("pointermove", move); c.removeEventListener("pointerup", up); c.removeEventListener("pointercancel", up);
        if (!panning) return;
        c.classList.remove("rr-panning");
        const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; // the click that ends a drag selects nothing
        window.addEventListener("click", stop, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", stop, true), 0);
      };
      c.addEventListener("pointermove", move); c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up);
    });
    // the map: press or drag on it to move the view there
    const map = els.minimap;
    const goTo = (e) => {
      const b = map.querySelector("svg").getBoundingClientRect();
      c.scrollLeft = ((e.clientX - b.left) / b.width) * base.w * zoom - c.clientWidth / 2;
      c.scrollTop = ((e.clientY - b.top) / b.height) * base.h * zoom - c.clientHeight / 2;
    };
    map.addEventListener("pointerdown", (e) => {
      if (!map.querySelector("svg")) return;
      e.preventDefault();
      map.setPointerCapture(e.pointerId);
      goTo(e);
      const move = (ev) => goTo(ev);
      const up = () => { map.removeEventListener("pointermove", move); map.removeEventListener("pointerup", up); };
      map.addEventListener("pointermove", move); map.addEventListener("pointerup", up);
    });
  }

  /** A dotted line from each "same text again" piece back to the group it repeats, with a caption: up from the
      piece into the room above its row, along, and into the group (from above when it is in the same row, from
      below when it is in a row before). */
  function drawLinks(L, lay) {
    for (const r of L.refs) {
      const g = L.groups.get(r.n.to);
      if (!g) continue;
      const row = lay.find((w) => Math.abs(w.y - r.y) < w.up + w.down) || lay[0];
      const lane = row.y - row.up + 8;
      const rx = r.x + r.w / 2, gx = g.x + g.w / 2;
      const into = g.top >= row.y - row.up ? g.top : g.bottom; // the same row: into its top; a row before: its bottom
      const label = `same text as ${RR.groupName(RR.refTarget(pattern, r.n))}`;
      L.links.append(s("g", { class: "rr-link", "data-testid": "rr-link", "data-from": r.n.id, "data-to": r.n.to },
        s("path", { class: "rr-link-line", d: `M${rx} ${r.y - BOX_H / 2}V${lane}H${gx}V${into}` }),
        s("circle", { class: "rr-link-end", cx: gx, cy: into, r: 3 }),
        s("text", { class: "rr-link-label", x: (rx + gx) / 2, y: lane - 4 }, label)));
    }
  }

  function renderOutput() {
    renderRegex();
    els.sentence.textContent = RR.sentence(pattern);
    renderVerbose();
    els.whole.checked = pattern.whole;
    if (document.activeElement !== els.name) els.name.value = pattern.name || "";
    els.nameError.hidden = RR.validName(pattern.name);
    els.undo.disabled = !undo.length;
    els.redo.disabled = !redo.length;
    renderExamples();
    renderTry();
  }

  /** The verbose form, its comments in the comment colour. */
  function renderVerbose() {
    const text = pattern.items.length ? RR.toVerbose(pattern) : "";
    els.verbose.replaceChildren(...text.split("\n").map((l) => {
      const k = l.search(/(^|\s)# /); // the regex never has an unescaped "# " (it is written \#)
      return k < 0 ? `${l}\n` : h("span", {}, l.slice(0, k), h("span", { class: "rr-vcomment" }, l.slice(k)), "\n");
    }));
  }

  /** The regex with syntax colours, each top-level piece's part underlined in its section colour. */
  function renderRegex() {
    const tok = (re) => RR.tokens(re).map((t) => h("span", { class: `rr-tok rr-tok-${t.kind}` }, t.text));
    const body = pattern.items.map((n, i) => {
      const re = RR.nodeRegex(n);
      return re ? h("span", { class: `rr-sec rr-sec-${i % RR.SECTION_COLOURS}`, title: RR.describeNode(n), "data-section": i,
        onmouseenter: () => highlightSection(i), onmouseleave: () => highlightSection(null) }, tok(re)) : null;
    });
    const name = RR.validName(pattern.name) && pattern.name;
    els.regex.replaceChildren(...[
      pattern.whole ? h("span", { class: "rr-tok rr-tok-anchor" }, "^") : null,
      name ? h("span", { class: "rr-tok rr-tok-group" }, `(?<${name}>`) : null,
      ...body,
      name ? h("span", { class: "rr-tok rr-tok-group" }, ")") : null,
      pattern.whole ? h("span", { class: "rr-tok rr-tok-anchor" }, "$") : null].filter(Boolean)); // (null would show as "null")
    // the text is the regex itself, even when the name is not valid yet
    if (els.regex.textContent !== RR.toRegex(Object.assign({}, pattern, { name: name || "" }))) els.regex.textContent = RR.toRegex(pattern);
  }

  /** Hovering a section (in the regex or a match) lights it up everywhere. */
  function highlightSection(i) {
    document.querySelectorAll(".rr-sec-on").forEach((e) => e.classList.remove("rr-sec-on"));
    if (i === null) return;
    const id = pattern.items[i] && pattern.items[i].id;
    document.querySelectorAll(`[data-section="${i}"]`).forEach((e) => e.classList.add("rr-sec-on"));
    if (id) document.querySelectorAll(`#rr-diagram [data-id="${id}"]`).forEach((e) => e.classList.add("rr-sec-on"));
  }

  /** A value split into its coloured sections. */
  function coloured(value, sections) {
    const r = RR.sectionsOf(pattern, value, sections);
    return { matched: r.matched, nodes: r.parts.map((part) => (part.section < 0
      ? h("span", { class: "rr-outside" }, part.text)
      : h("span", { class: `rr-sec rr-sec-${part.section % RR.SECTION_COLOURS}`, "data-section": part.section,
        title: RR.describeNode(pattern.items[part.section]),
        onmouseenter: () => highlightSection(part.section), onmouseleave: () => highlightSection(null) }, part.text))) };
  }

  function compiled() {
    try { return new RegExp(RR.toRegex(Object.assign({}, pattern, { name: RR.validName(pattern.name) ? pattern.name : "" })), "u"); }
    catch (_) { return null; }
  }

  /** The table's columns and the regex that fills them: every group outside a check, in the order they are defined
      (the pattern's own capture name first); a group that captures nothing too, unless that is switched off. If that
      regex cannot be built, the captures of the real regex only. */
  function tableColumns() {
    const p = Object.assign({}, pattern, { name: RR.validName(pattern.name) ? pattern.name : "" });
    const all = RR.spyRegex(p);
    if (all) return { re: all.re, cols: all.cols.filter((c) => c.captured || els.plainCols.checked) };
    const re = compiled();
    if (!re) return { re: null, cols: [] };
    const nums = RR.numbers(p), cols = [];
    if (p.name) cols.push({ n: 1, name: p.name, captured: true, whole: true, id: "pattern" });
    for (const g of RR.captures(p)) cols.push({ n: nums.get(g.id), name: g.name || "", captured: true, id: g.id });
    return { re, cols };
  }

  /** What a group captured: its text, "(empty)", or "–" when it took no part in the match. */
  function captureCell(m, col) {
    let v = !m ? undefined : col.key !== undefined ? (m.groups || {})[col.key] : m[col.n];
    if (v === "" && col.optional) v = undefined; // an optional group that matched nothing was left out
    return h("td", { class: `rr-cap${col.captured ? "" : " rr-cap-plain-cell"}`, "data-testid": "rr-capture", "data-group": col.name || (col.n ? `\\${col.n}` : "group") },
      v === undefined ? h("span", { class: "rr-cap-none", title: "this group took no part in the match" }, "–")
        : v === "" ? h("span", { class: "rr-cap-none" }, "(empty)") : h("code", {}, v));
  }

  /** A column heading: the number a captured group is referred to by (\1 …) and its name; a group that captures
      nothing has no number. */
  function columnHead(c) {
    if (c.whole) return h("th", { title: "the capture name: all of the match", "data-testid": "rr-capture-head" }, c.name);
    if (!c.captured) return h("th", { class: "rr-cap-plain", "data-testid": "rr-capture-head", title: "This group captures nothing, so it has no number " +
      "and cannot be referred to. Pick it for a Same text again to make it capture.",
      onmouseenter: () => lightGroup(c.id, true), onmouseleave: () => lightGroup(c.id, false) }, "group");
    return h("th", { "data-testid": "rr-capture-head", title: `Group ${c.n}: \\${c.n} refers to it${c.name ? `, as does \\k<${c.name}>` : ""}`,
      onmouseenter: () => lightGroup(c.id, true), onmouseleave: () => lightGroup(c.id, false) },
    h("span", { class: "rr-cap-num" }, `\\${c.n}`), c.name ? ` ${c.name}` : "");
  }

  /** A table: headers (`head`, then one per capture group) over the given rows. */
  function captureTable(testid, cols, head, rows) {
    return h("div", { class: "rr-cap-wrap" }, h("table", { class: "rr-cap-table", "data-testid": testid },
      h("thead", {}, h("tr", {}, ...head.map((t) => h("th", {}, t)), ...cols.map(columnHead))),
      h("tbody", {}, ...rows)));
  }

  /** Hovering a capture column lights its group up in the diagram. */
  function lightGroup(id, on) {
    document.querySelectorAll(`#rr-diagram [data-id="${id}"]`).forEach((e) => e.classList.toggle("rr-sec-on", on));
  }

  function renderExamples() {
    const re = compiled();
    const list = pattern.items.length ? RR.examples(pattern, 8) : [];
    const sections = RR.sectionRegex(pattern);
    const value = (v) => h("code", {}, v === "" ? "(empty)" : coloured(v, sections).nodes);
    const { re: all, cols } = re ? tableColumns() : { cols: [] };
    els.plainColsRow.hidden = !(RR.spyRegex(pattern) || { cols: [] }).cols.some((c) => !c.captured);
    if (!cols.length) {
      els.examples.replaceChildren(h("ul", { class: "rr-examples" }, ...list.map((v) => h("li", { class: re && re.test(v) ? "" : "rr-bad", "data-testid": "rr-example" }, value(v)))));
      return;
    }
    // with capture groups: a table, the value and what each group captured from it
    els.examples.replaceChildren(captureTable("rr-examples-table", cols, ["Value"], list.map((v) => {
      const m = all.exec(v);
      return h("tr", { class: m ? "" : "rr-bad" }, h("td", { class: "rr-cap-value", "data-testid": "rr-example", "data-value": v }, value(v)),
        ...cols.map((c) => captureCell(m, c)));
    })));
  }

  function renderTry() {
    const re = compiled();
    const lines = els.tryInput.value.split("\n").filter((l) => l.length);
    const sections = RR.sectionRegex(pattern);
    const tick = (m) => h("span", { class: "rr-tick" }, m ? "✓" : "✗");
    const shown = (l, m) => h("code", {}, m ? (sections ? coloured(l, sections).nodes : l) : l);
    const { re: all, cols } = re ? tableColumns() : { cols: [] };
    if (!cols.length) {
      els.tryOut.replaceChildren(h("ul", { class: "rr-try" }, ...lines.map((l) => {
        const m = re ? re.exec(l) : null;
        return h("li", { class: m ? "rr-yes" : "rr-no", "data-testid": "rr-try-result" }, tick(m), shown(l, m));
      })));
      return;
    }
    els.tryOut.replaceChildren(captureTable("rr-try-table", cols, ["", "Value"], lines.map((l) => {
      const m = all.exec(l);
      return h("tr", { class: m ? "rr-yes" : "rr-no", "data-testid": "rr-try-result" }, h("td", {}, tick(m)),
        h("td", { class: "rr-cap-value", "data-value": l }, shown(l, m)), ...cols.map((c) => captureCell(m, c)));
    })));
  }

  // --- editing -----------------------------------------------------------------------------------
  /** Select a piece. With `extend` (Shift+click), select the run of pieces from the selected one to this one instead,
      if they are in the same sequence. */
  function select(id, extend) {
    closeMenu();
    if (extend && selected && id && id !== selected) {
      const a = RR.find(pattern.items, selected), b = RR.find(pattern.items, id);
      if (a && b && a.list === b.list) {
        const lo = Math.min(a.index, b.index), hi = Math.max(a.index, b.index);
        range = a.list.slice(lo, hi + 1).map((n) => n.id);
        render();
        openEditor(false);
        return;
      }
    }
    range = [];
    selected = id;
    render();
    openEditor(true);
  }

  /** {list, index, count, nodes} for the Shift+click run, or null. */
  function rangeAt() {
    if (range.length < 2) return null;
    const first = RR.find(pattern.items, range[0]);
    if (!first) return null;
    const nodes = range.map((id) => RR.find(pattern.items, id));
    if (nodes.some((x) => !x || x.list !== first.list)) return null;
    const index = Math.min(...nodes.map((x) => x.index));
    return { list: first.list, index, count: nodes.length, nodes: first.list.slice(index, index + nodes.length) };
  }

  /** Wrap the selected run (or the one selected piece) in a group. */
  function groupSelection() {
    const r = rangeAt();
    const at = r ? null : RR.find(pattern.items, selected);
    if (!r && !at) return;
    const list = r ? r.list : at.list, index = r ? r.index : at.index, count = r ? r.count : 1;
    const group = RR.make("group", { items: list.slice(index, index + count) });
    change(() => list.splice(index, count, group));
    select(group.id);
  }

  function ungroup() {
    const at = RR.find(pattern.items, selected);
    if (!at || at.node.type !== "group") return;
    change(() => at.list.splice(at.index, 1, ...at.node.items));
    select(null);
  }

  function removeRange() {
    const r = rangeAt();
    if (!r) return;
    change(() => r.list.splice(r.index, r.count));
    select(null);
  }

  /** `merge`: part of the change just made (one undo step). */
  /** `to`: for "same text again", the group it repeats (one that captures nothing is made to capture). */
  function insert(list, index, type, merge, to) {
    const node = type === "ref" ? RR.make("ref", { to: to ? to.id : null }) : RR.make(type);
    const apply = () => { if (to) capture(to); list.splice(index, 0, node); };
    if (merge) { apply(); save(); render(); } else change(apply);
    // a new choice: start typing its first option
    select(type === "choice" ? node.options[0][0].id : node.id);
  }

  /** Add an option to a choice: ask what it starts with (or nothing, so the choice can be left out). Closing the menu
      adds nothing. */
  function addOption(choice, anchor) {
    openInsertMenu(null, 0, anchor, {
      title: "New option",
      nothing: () => { change(() => choice.options.push([])); select(choice.id); },
      pick: (type, to) => {
        const list = [];
        change(() => choice.options.push(list));
        insert(list, 0, type, true, to);
      },
    });
  }

  function removeSelected() {
    if (rangeAt()) { removeRange(); return; }
    const at = selected && RR.find(pattern.items, selected);
    if (!at) return;
    change(() => at.list.splice(at.index, 1));
    select(null);
  }

  /** Replace a text piece with the pieces it is cut into; the first (or `pick`-th) is selected. */
  function splitText(n, at, pick) {
    const where = RR.find(pattern.items, n.id);
    const parts = where && RR.splitText(n, at);
    if (!parts) return;
    change(() => where.list.splice(where.index, 1, ...parts));
    const first = parts.length === 1 ? parts[0].items : parts;
    select(first[Math.min(pick || 0, first.length - 1)].id);
  }

  /** Split at the cursor in the Text box; a selection is cut out as a piece of its own, which is then selected. */
  function splitAtCursor(n) {
    const box = els.editor.querySelector("#rr-text");
    const a = box ? box.selectionStart : 0, b = box ? box.selectionEnd : 0;
    splitText(n, [a, b], a !== b && a > 0 ? 1 : 0);
  }

  /** A small piece as drawn in the diagram, for the example on a button: "text" (a pill) or "alnum" (characters). */
  const mini = (kind, label) => h("span", { class: `rr-mini rr-mini-${kind}` }, label);

  /** A button showing a small example of what it does, with a short caption; `name` is its accessible name. */
  function iconButton(testid, name, title, onclick, example, caption, extra) {
    // example: [pieces] in a row, or { before, after }: stacked, before over after, which saves width
    const pic = Array.isArray(example) ? [h("span", { class: "rr-mini-row" }, ...example)]
      : [h("span", { class: "rr-mini-row" }, ...example.before), h("span", { class: "rr-mini-down" }, example.arrow || "↓"), h("span", { class: "rr-mini-row" }, ...example.after)];
    return h("button", Object.assign({ type: "button", class: `rr-small rr-icon-btn${Array.isArray(example) ? "" : " rr-icon-stack"}`, "data-testid": testid,
      "aria-label": name, title: `${name}: ${title}`, onclick }, extra || {}), ...pic, h("span", { class: "rr-icon-caption" }, caption));
  }

  // the stacked examples of the actions on pieces
  const ICONS = {
    group: () => ({ before: [mini("text", "ab"), mini("text", "cd")], after: [h("span", { class: "rr-mini-group" }, mini("text", "ab"), mini("text", "cd"))] }),
    ungroup: () => ({ before: [h("span", { class: "rr-mini-group" }, mini("text", "ab"), mini("text", "cd"))], after: [mini("text", "ab"), mini("text", "cd")] }),
    del: (two) => ({ before: [h("span", { class: "rr-mini-struck" }, mini("text", "ab"), two ? mini("text", "cd") : null)], after: [h("span", { class: "rr-mini-track" })] }),
    text: () => ({ before: [mini("text", "ab"), mini("text", "cd")], after: [mini("text", "abcd")] }),
    chars: () => ({ before: [mini("letters", "a–z"), mini("digits", "0–9")], after: [mini("alnum", "a–z0–9")] }),
    // the selected piece (outlined) swaps places with its neighbour
    moveLeft: () => ({ arrow: "↙", before: [mini("text", "ab"), mini("text rr-mini-sel", "cd")], after: [mini("text rr-mini-sel", "cd"), mini("text", "ab")] }),
    split: () => ({ before: [mini("text", "ab-01")], after: [mini("text", "ab"), mini("text", "-"), mini("text", "01")] }),
    textToChars: () => ({ before: [mini("text", "a1")], after: [mini("alnum", "a–z0–9")] }),
    choiceToChars: () => ({ before: [h("span", { class: "rr-mini-choice" }, mini("text", "6"), mini("text", "65"))], after: [mini("digits", "0–9")] }),
    // as in the diagram: a line over the piece that goes round it, its label ("?") on top
    optional: () => ({ before: [mini("text", "ab")], after: [h("span", { class: "rr-mini-opt" }, h("span", { class: "rr-mini-opt-q" }, "?"),
      h("span", { class: "rr-mini-opt-line" }), mini("text", "ab"))] }),
    repeat: () => ({ before: [mini("text", "ab")], after: [mini("text", "ab"), h("span", { class: "rr-mini-times" }, "1+")] }),
    once: () => ({ before: [mini("text", "ab"), h("span", { class: "rr-mini-times" }, "1+")], after: [mini("text", "ab")] }),
    times: (t) => [mini("letters", "a–z"), h("span", { class: "rr-mini-count" }, t)],
    note: () => [h("span", { class: "rr-mini-note" }, "# …"), mini("text", "ab")],
    copy: () => [h("span", { class: "rr-mini-code" }, "/ab/")],
    name: () => ({ before: [h("span", { class: "rr-mini-group" }, mini("text", "ab"))],
      after: [h("span", { class: "rr-mini-group rr-mini-named" }, h("span", { class: "rr-mini-tag" }, "id"), mini("text", "ab"))] }),
    pullOut: () => ({ before: [h("span", { class: "rr-mini-choice" }, mini("text", "abc"), mini("text", "abd"))],
      after: [mini("text", "ab"), h("span", { class: "rr-mini-choice" }, mini("text", "c"), mini("text", "d"))] }),
    covered: () => [mini("text", "a1"), h("span", { class: "rr-mini-bang" }, "!")],
    addOption: () => [h("span", { class: "rr-mini-choice" }, mini("text", "a"), h("span", { class: "rr-mini-plus" }, "+"))],
    moveRight: () => ({ arrow: "↘", before: [mini("text rr-mini-sel", "ab"), mini("text", "cd")], after: [mini("text", "cd"), mini("text rr-mini-sel", "ab")] }),
  };

  /** The Text piece's Split and Convert to characters buttons follow what is typed. */
  function updateTextActions(n) {
    const q = (t) => els.editor.querySelector(`[data-testid=${t}]`);
    if (!q("rr-to-chars")) return;
    q("rr-split-cursor").disabled = n.text.length < 2;
    q("rr-split-parts").disabled = !RR.textBreaks(n.text).length;
    q("rr-to-chars").disabled = !n.text;
    q("rr-to-chars-hint").textContent = n.text
      ? `Convert to characters: ${RR.toRegexBody([RR.textToChars(n)])}, ${RR.describeNode(RR.textToChars(n))}, instead of exactly “${n.text}”.`
      : "Type some text to split it or turn it into characters.";
  }

  /** What Convert / Merge into characters would give, in words, or why it cannot. */
  function charsHint(nodes, verb) {
    const c = RR.toChars(nodes);
    return c ? `${verb} ${RR.toRegexBody([c])}: ${RR.describeNode(c)}.`
      : "Only text, characters, and plain groups or one ofs of those can become characters (not checks, captures, “not” characters or any character).";
  }

  /** Replace `count` text pieces of `list` from `index` with the one text they make. */
  function mergeText(list, index, count) {
    const t = RR.mergeText(list.slice(index, index + count));
    if (!t) return;
    change(() => list.splice(index, count, t));
    select(t.id);
  }

  /** Replace `count` pieces of `list` from `index` with the one Characters piece they could be. */
  function toChars(list, index, count) {
    const c = RR.toChars(list.slice(index, index + count));
    if (!c) return;
    change(() => list.splice(index, count, c));
    select(c.id);
  }

  /** "Option 2 (this-jg-dit8-fd-7543) is matched by option 1 too, so it adds nothing." */
  function coveredWords(n, cov) {
    const by = cov.by.map((j) => `option ${j + 1}`).join(" and ");
    return `Option ${cov.index + 1} (“${cov.text}”) is matched by ${by} too, so it adds nothing.`;
  }

  /** Remove the options a one of has that others cover (one undo step). */
  function removeCovered(n) {
    dropOptions(n, RR.coveredOptions(n).map((c) => n.options[c.index]));
  }

  /** Remove these options of a one of (one undo step). With one option left (and the one of not optional or
      repeated), there is nothing to choose between: its pieces go back in line. */
  function dropOptions(n, lists) {
    if (!lists.length) return;
    const where = RR.find(pattern.items, n.id);
    let keep = n.options.filter((o) => !lists.includes(o));
    const unwrap = where && keep.length === 1 && keep[0].length && n.min === 1 && n.max === 1 && !n.note;
    change(() => { if (unwrap) where.list.splice(where.index, 1, ...keep[0]); else n.options = keep; });
    if (unwrap) select(null); else select(n.id);
  }

  /** The menu item removing the options another option already matches (marked "!"), or saying there are none. */
  function coveredItems(n, item) {
    const found = RR.coveredOptions(n);
    return [item(found.length ? `Remove the ${found.length} covered option${found.length > 1 ? "s" : ""}` : "No covered options",
      found.length ? "marked !: another option matches them too, so what the one of matches stays the same"
        : "no fixed-text option is matched by another option too", () => removeCovered(n), "rr-choice-menu-remove-covered", !found.length, ICONS.covered())];
  }

  /** "options 1, 2 and 4" */
  function optionWords(idx) {
    const ns = idx.map((i) => i + 1);
    return `option${ns.length > 1 ? "s" : ""} ${ns.length > 1 ? `${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}` : ns[0]}`;
  }

  /** "this-[a-z]{2}-…-fd-[0-9]{4}": what pulling out leaves around the parts that differ. */
  function pulledWords(r) {
    return `${RR.toRegexBody(r.start)}…${RR.toRegexBody(r.end)}`;
  }

  /** The menu items pulling out what options share at their start and end: from all of them, and from the options
      that share the most when that is not all of them. */
  function pullOutItems(n, item) {
    const all = RR.pullOutCommon(n);
    const best = RR.bestPullOut(n);
    const some = best && best.length < n.options.length ? RR.pullOutCommon(n, best) : null;
    const items = [item(all ? "Pull out the common start/end" : "No common start/end",
      all ? `${pulledWords(all)}: one path with a one of for the parts that differ`
        : some ? "the options do not all start or end the same" : "no two options start or end the same",
      () => pullOut(n, null), "rr-pull-out", !all, ICONS.pullOut())];
    if (some) items.push(item(`Pull out from ${optionWords(best)}`, `${pulledWords(some)}: they share the most`,
      () => pullOut(n, best), "rr-pull-out-some", false, ICONS.pullOut()));
    return items;
  }

  /** Make the options (all, or those at `indexes`) one path: their shared start, a one of the rest, their shared end
      (one undo step). With one option left, the one of goes: its pieces back in line, or a group if it repeats. */
  function pullOut(n, indexes) {
    const r = RR.pullOutCommon(n, indexes);
    const where = RR.find(pattern.items, n.id);
    if (!r || !where) return;
    if (r.options.length > 1) { change(() => { n.options = r.options; }); select(n.id); return; }
    const pieces = r.options[0];
    if (n.min === 1 && n.max === 1 && !n.note) { change(() => where.list.splice(where.index, 1, ...pieces)); select(null); return; }
    const g = RR.make("group", { items: pieces, min: n.min, max: n.max });
    if (n.lazy) g.lazy = true;
    if (n.note) g.note = n.note;
    change(() => where.list.splice(where.index, 1, g));
    select(g.id);
  }

  /** The menu of a "!" mark: remove the covered option, or keep it. */
  function openCoveredMenu(n, list, cov, anchor) {
    closeMenu();
    const menu = h("div", { class: "rr-menu", role: "menu", "data-testid": "rr-covered-menu" },
      h("div", { class: "rr-menu-title" }, coveredWords(n, cov)),
      h("button", { type: "button", role: "menuitem", "data-testid": "rr-covered-remove",
        onclick: () => { closeMenu(); dropOptions(n, [list]); } },
      h("span", { class: "rr-menu-words" }, h("strong", {}, "Remove this option"), h("span", {}, "what the one of matches stays the same"))),
      h("button", { type: "button", role: "menuitem", onclick: () => closeMenu() },
        h("span", { class: "rr-menu-words" }, h("strong", {}, "Keep it"), h("span", {}, "for example, to show it as an example"))));
    document.body.append(menu);
    position(menu, anchor.getBoundingClientRect());
    menu.querySelector("button").focus();
    els.menu = menu;
    els.menuAnchor = anchor;
  }

  /** One entry of a menu: a label in bold over a few words on what it does, and a small example of it when `icon` is
      given (an ICONS example: [pieces], or { before, after } shown as before → after), on the right. */
  const item = (label, words, act, testid, disabled, icon) => h("button", { type: "button", role: "menuitem", "data-testid": testid, disabled: !!disabled,
    onclick: () => { closeMenu(); act(); } }, h("span", { class: "rr-menu-words" }, h("strong", {}, label), words ? h("span", {}, words) : null),
  icon ? menuIcon(icon) : null);

  function menuIcon(example) {
    const row = Array.isArray(example) ? example
      : [...example.before, h("span", { class: "rr-mini-arrow" }, "→"), ...example.after];
    return h("span", { class: "rr-menu-icon", "aria-hidden": "true" }, h("span", { class: "rr-mini-row" }, ...row));
  }

  /** Show a menu under `rect` (default: the anchor's), following `anchor` as the view moves. */
  function showMenu(menu, anchor, rect) {
    document.body.append(menu);
    position(menu, rect || anchor.getBoundingClientRect());
    const first = menu.querySelector("button:not([disabled])");
    if (first) first.focus();
    els.menu = menu;
    els.menuAnchor = anchor;
  }

  /** The right-click menu of a piece (or of the Shift+click run it is in), at `rect` (the pointer). */
  function openContextMenu(id, rect) {
    closeMenu();
    const anchorFor = () => els.diagram.querySelector(`[data-id="${id}"]`) || els.diagram; // after a render: the piece drawn again
    const r = rangeAt();
    if (r && range.includes(id)) {
      const t = RR.mergeText(r.nodes), c = RR.toChars(r.nodes);
      showMenu(h("div", { class: "rr-menu", role: "menu", "data-testid": "rr-context-menu" },
        h("div", { class: "rr-menu-title" }, `${r.count} pieces`),
        item("Group them", "one piece, to make optional or repeat together", groupSelection, "rr-ctx-group", false, ICONS.group()),
        item("Merge into text", t ? `“${t.text}”` : "only text, each a fixed number of times", () => mergeText(r.list, r.index, r.count), "rr-ctx-merge-text", !t, ICONS.text()),
        item("Merge into characters", c ? `${RR.toRegexBody([c])}: ${RR.describeNode(c)}` : "not possible for these pieces", () => toChars(r.list, r.index, r.count), "rr-ctx-merge-chars", !c, ICONS.chars()),
        item("Copy as regex", RR.toRegexBody(r.nodes), () => copyText(RR.toRegexBody(r.nodes)), "rr-ctx-copy", false, ICONS.copy()),
        item("Delete them", "", removeRange, "rr-ctx-delete", false, ICONS.del(true))), anchorFor(), rect);
      return;
    }
    if (selected !== id || range.length) select(id);
    const at = RR.find(pattern.items, id);
    if (!at) return;
    const n = at.node, items = [];
    const titles = { text: "Text", chars: "Characters", any: "Any character", choice: "One of", group: n.look ? "Check" : "Group", raw: "Regex", edge: "Start / end", ref: "Same text again" };
    if (n.type === "text") {
      const breaks = RR.textBreaks(n.text);
      items.push(item("Convert to characters", n.text ? RR.toRegexBody([RR.textToChars(n)]) : "type some text first", () => textToChars(n), "rr-ctx-chars", !n.text, ICONS.textToChars()),
        item("Split into parts", breaks.length ? "between letters, digits and other characters" : "it is all one kind", () => splitText(n, breaks), "rr-ctx-split", !breaks.length, ICONS.split()));
    }
    if (n.type === "choice") {
      const c = RR.toChars([n]);
      items.push(item("Convert to characters", c ? RR.toRegexBody([c]) : "not possible for these options", () => toChars(at.list, at.index, 1), "rr-ctx-chars", !c, ICONS.choiceToChars()),
        ...pullOutItems(n, item), ...coveredItems(n, item), item("Add an option", "", () => addOption(n, anchorFor()), "rr-ctx-add-option", false, ICONS.addOption()));
    }
    if (n.type === "group" && !n.look) {
      items.push(item(n.name ? "Rename" : "Name it", n.name ? `saved as ${n.name}` : "save what it matches under a name",
        () => openNameMenu(n, anchorFor()), "rr-ctx-name", false, ICONS.name()));
    }
    if (n.type === "chars") {
      // how many characters: picking one selects the piece, so its − / + show under it in the diagram
      const kind = repeatKind(n), now = `now ${repeatLabel(n.min, n.max).replace(/ times?$/, "")}: use − / + under it`;
      const count = (k, label, words, icon) => item(label, kind === k ? now : words, () => { setRepeatKind(n, k); select(n.id); },
        `rr-ctx-times-${k}`, kind === k, icon);
      items.push(count("exactly", "Exactly …", "a set number of characters, e.g. 4", ICONS.times("4")),
        count("between", "Between … and …", "from one number to another, e.g. 2 to 5", ICONS.times("2–5")),
        count("atleast", "At least …", "that many or more, e.g. 3 or more", ICONS.times("3+")));
      const opt = charsOptional(n);
      items.push(item(opt ? "Not optional" : "Make optional", opt ? "it must be there" : "none, or as many as set",
        () => setCharsOptional(n, !opt), "rr-ctx-optional", false, opt ? ICONS.once() : ICONS.optional()));
    } else if (!RR.fixed(n)) {
      if (n.min === 1 && n.max === 1) items.push(item("Make optional", "it can be left out", () => change(() => Object.assign(n, { min: 0, max: 1 })), "rr-ctx-optional", false, ICONS.optional()),
        item("Repeat it", "once or more", () => change(() => Object.assign(n, { min: 1, max: null })), "rr-ctx-repeat", false, ICONS.repeat()));
      else items.push(item("Just once", "not optional, not repeated", () => change(() => { Object.assign(n, { min: 1, max: 1 }); delete n.lazy; }), "rr-ctx-once", false, ICONS.once()));
    }
    items.push(n.type === "group" ? item("Ungroup", "its pieces back in line", ungroup, "rr-ctx-ungroup", false, ICONS.ungroup())
      : item("Put in a group", "", groupSelection, "rr-ctx-group", false, ICONS.group()),
      item(n.note ? "Edit the comment" : "Add a comment", "shown over the piece", () => { const t = els.editor.querySelector("#rr-note"); if (t) t.focus(); }, "rr-ctx-comment", false, ICONS.note()),
      item("Copy as regex", RR.nodeRegex(n) || "(nothing)", () => copyText(RR.nodeRegex(n)), "rr-ctx-copy", false, ICONS.copy()),
      item("Delete", "", removeSelected, "rr-ctx-delete", false, ICONS.del(false)));
    showMenu(h("div", { class: "rr-menu", role: "menu", "data-testid": "rr-context-menu" }, h("div", { class: "rr-menu-title" }, titles[n.type]), ...items), anchorFor(), rect);
  }

  async function copyText(t) { try { await navigator.clipboard.writeText(t); } catch (_) { /* no clipboard here */ } }

  /** The plain optional group holding only this piece ((?:[a-z]{4})?), if it is in one. */
  function optionalShell(n) {
    let shell = null;
    RR.walk(pattern.items, (g) => { if (g.type === "group" && g.items.length === 1 && g.items[0] === n) shell = g; });
    return shell && shell.min === 0 && shell.max === 1 && !shell.look && !shell.name && !shell.capture && !shell.note && !shell.lazy ? shell : null;
  }

  /** Can a Characters piece be left out: as a whole (in an optional group) or because it takes 0 characters. */
  const charsOptional = (n) => !!optionalShell(n) || n.min === 0;

  /** Make a Characters piece optional as a whole ([a-z]{4} -> (?:[a-z]{4})?: none, or all four), or not. */
  function setCharsOptional(n, on) {
    if (on === charsOptional(n)) return;
    const shell = optionalShell(n);
    if (on) {
      const where = RR.find(pattern.items, n.id);
      if (!where) return;
      change(() => where.list.splice(where.index, 1, RR.make("group", { items: [n], min: 0, max: 1 })));
    } else if (shell) {
      const where = RR.find(pattern.items, shell.id);
      if (!where) return;
      change(() => where.list.splice(where.index, 1, n));
    } else change(() => { n.min = 1; if (n.max !== null && n.max < 1) n.max = 1; });
    select(n.id);
  }

  /** A small popup to name a group (save what it matches), from its "name" button or the right-click menu. */
  function openNameMenu(n, anchor, rect) {
    closeMenu();
    const box = h("input", { type: "text", value: n.name || "", spellcheck: false, autocomplete: "off", placeholder: "e.g. tenant_name",
      "data-testid": "rr-name-input", "aria-label": "Group name" });
    const bad = h("small", { class: "rr-name-error", "data-testid": "rr-name-error", hidden: true }, "Letters, digits and _ only, not starting with a digit.");
    const save = () => {
      const v = box.value.trim();
      if (!RR.validName(v)) { box.classList.add("rr-invalid"); bad.hidden = false; box.focus(); return; }
      closeMenu();
      if ((n.name || "") !== v) change(() => { if (v) n.name = v; else delete n.name; });
      select(n.id);
    };
    box.addEventListener("input", () => { const ok = RR.validName(box.value.trim()); box.classList.toggle("rr-invalid", !ok); bad.hidden = ok; });
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); save(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(); }
    });
    const menu = h("div", { class: "rr-menu rr-name-menu", role: "dialog", "aria-label": "Name this group", "data-testid": "rr-name-menu" },
      h("div", { class: "rr-menu-title" }, n.name ? "Rename this group" : "Name this group"),
      box, bad,
      h("small", { class: "rr-name-hint" }, "What the group matches is saved under this name: (?<name>…). In AzureAnon it is the category the match is added to."),
      h("div", { class: "rr-row" },
        h("button", { type: "button", class: "rr-small", "data-testid": "rr-name-save", onclick: save }, "Save"),
        n.name ? h("button", { type: "button", class: "rr-small", "data-testid": "rr-name-remove",
          onclick: () => { closeMenu(); change(() => { delete n.name; }); select(n.id); } }, "Remove the name") : null,
        h("button", { type: "button", class: "rr-small", onclick: () => closeMenu() }, "Cancel")));
    showMenu(menu, anchor, rect);
    box.focus();
    box.select();
  }

  /** The "edit ▾" menu of a one of. */
  function openChoiceMenu(n, anchor) {
    closeMenu();
    const where = () => RR.find(pattern.items, n.id);
    const c = RR.toChars([n]);
    const menu = h("div", { class: "rr-menu rr-choice-menu", role: "menu", "data-testid": "rr-choice-menu" },
      h("div", { class: "rr-menu-title" }, "One of"),
      item("Convert to characters", c ? `${RR.toRegexBody([c])}: ${RR.describeNode(c)}` : charsHint([n], ""),
        () => { const w = where(); if (w) toChars(w.list, w.index, 1); }, "rr-choice-menu-chars", !c),
      ...pullOutItems(n, item),
      ...coveredItems(n, item),
      item("Add an option", "another branch, starting with a piece you pick", () => addOption(n, anchor), "rr-choice-menu-add"),
      item("Add “nothing”", "so the whole one of can be left out", () => { change(() => n.options.push([])); select(n.id); }, "rr-choice-menu-nothing"),
      item("Put in a group", "to repeat it or name it with pieces around it", () => { select(n.id); groupSelection(); }, "rr-choice-menu-group"),
      item("Select it", "to change it in the Selected piece pane", () => select(n.id), "rr-choice-menu-select"),
      item("Delete", "the whole one of", () => { const w = where(); if (w) { change(() => w.list.splice(w.index, 1)); select(null); } }, "rr-choice-menu-delete"));
    showMenu(menu, anchor);
  }

  function textToChars(n) {
    const where = RR.find(pattern.items, n.id);
    if (!where) return;
    const c = RR.textToChars(n);
    change(() => where.list.splice(where.index, 1, c));
    select(c.id);
  }

  function move(dir) {
    const at = RR.find(pattern.items, selected);
    const to = at.index + dir;
    if (to < 0 || to >= at.list.length) return;
    change(() => { at.list.splice(at.index, 1); at.list.splice(to, 0, at.node); });
    openEditor();
  }

  // --- the insert menu -------------------------------------------------------------------------
  // single pieces first, then the ones that hold other pieces (below a line)
  const KINDS = [
    ["text", "Text", "exact letters, e.g. loc or -"],
    ["chars", "Characters", "letters or digits from a set, e.g. 4 lowercase letters"],
    ["any", "Any character", "anything at all, e.g. 1–3 of any character"],
    null,
    ["choice", "One of…", "choose between options, e.g. abc or def"],
    ["group", "Group", "pieces that repeat or can be left out together, e.g. -01 -02"],
    null,
    ["check", "Check…", "must (or must not) come next or just before; matches no characters, e.g. not just after a letter"],
    ["edge", "Start / end", "the start or end of the text, or a word boundary"],
    ["ref", "Same text again…", "exactly what a group matched, e.g. the same quote mark; you pick the group next", (p) => RR.groupsInOrder(p).length > 0],
  ];

  /** A small drawing of a kind of piece, in the diagram's own style, for the insert menu. */
  function sample(type) {
    const tall = type === "group" || type === "check";
    const W = 92, H = type === "choice" ? 50 : tall ? 40 : type === "ref" ? 36 : 30, y = type === "choice" ? 17 : tall ? 25 : 15;
    const track = (x1, x2, yy) => s("path", { class: "rr-track", d: `M${x1} ${yy}H${x2}` });
    const box = (cls, x, yy, w, label, round, mono) => s("g", { class: `rr-node ${cls}` },
      s("rect", { x, y: yy - 10, width: w, height: 20, rx: round ? 10 : 4 }),
      s("text", { x: x + w / 2, y: yy + 4, class: mono ? "rr-mono" : "", style: "font-size:11px" }, label));
    const kids = [];
    if (type === "text") kids.push(track(0, W, y), box("rr-text", 24, y, 44, "loc", true, true));
    if (type === "chars") kids.push(track(0, W, y), box("rr-chars", 20, y, 52, "a–z 0–9"));
    if (type === "any") kids.push(track(0, W, y), box("rr-any", 22, y, 48, "any"));
    if (type === "group") {
      kids.push(s("g", { class: "rr-choice rr-group" }, s("rect", { x: 6, y: 3, width: W - 12, height: H - 6, rx: 6, class: "rr-choice-frame" })),
        track(0, W, y), box("rr-text", 14, y, 26, "-", true, true), box("rr-chars", 48, y, 30, "0–9"));
    }
    if (type === "choice") {
      const y2 = y + 22;
      kids.push(s("g", { class: "rr-choice" }, s("rect", { x: 8, y: 3, width: W - 16, height: H - 6, rx: 6, class: "rr-choice-frame" })),
        track(0, 20, y), track(W - 20, W, y),
        s("path", { class: "rr-track", d: `M14 ${y}Q20 ${y} 20 ${y + 6}V${y2 - 6}Q20 ${y2} 26 ${y2}H${W - 26}Q${W - 20} ${y2} ${W - 20} ${y2 - 6}V${y + 6}Q${W - 20} ${y} ${W - 14} ${y}` }),
        track(20, W - 20, y), box("rr-text", 30, y, 32, "abc", true, true), box("rr-text", 30, y2, 32, "def", true, true));
    }
    if (type === "check") {
      kids.push(s("g", { class: "rr-choice rr-group rr-look" }, s("rect", { x: 6, y: 3, width: W - 12, height: H - 6, rx: 6, class: "rr-choice-frame" }),
        s("text", { x: 11, y: 12, class: "rr-choice-tab", style: "font-size:8px" }, "followed by")),
      track(0, W, y), box("rr-text", 30, y, 32, ".", true, true));
    }
    if (type === "edge") kids.push(track(0, W, y), box("rr-edge", 12, y, 68, "start of text", true));
    if (type === "ref") {
      kids.push(s("g", { class: "rr-choice rr-group rr-linked" }, s("rect", { x: 2, y: 9, width: 30, height: H - 12, rx: 5, class: "rr-choice-frame" })),
        track(0, W, y + 3), box("rr-chars", 8, y + 3, 18, "\"'"), box("rr-ref", 44, y + 3, 42, "same"),
        s("path", { class: "rr-link-line", d: `M65 ${y - 7}V3H17V9` }));
    }
    if (type === "nothing") kids.push(track(0, W, y), s("text", { x: W / 2, y: y - 5, class: "rr-repeat", style: "font-size:10px" }, "(left out)"));
    return s("svg", { class: "rr-sample", width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" }, ...kids);
  }

  /** `option`: the menu is for a new option of a choice ({title, pick(type), nothing()}) instead of a place in a list. */
  function openInsertMenu(list, index, anchor, option) {
    closeMenu();
    const pick = (type) => {
      closeMenu();
      // same text again: ask which group first
      if (type === "ref") { openRefMenu(anchor, (g) => (option ? option.pick("ref", g) : insert(list, index, "ref", false, g))); return; }
      if (option) option.pick(type); else insert(list, index, type);
    };
    const item = (testid, label, hint, type, onclick) => h("button", { type: "button", role: "menuitem", "data-testid": testid, onclick },
      h("span", { class: "rr-menu-words" }, h("strong", {}, label), h("span", {}, hint)), sample(type));
    const menu = h("div", { class: "rr-menu", role: "menu", "data-testid": "rr-insert-menu" },
      h("div", { class: "rr-menu-title" }, option ? option.title : "Add here"),
      KINDS.filter((k) => !k || !k[3] || k[3](pattern)).map((k) => (k ? item(`rr-insert-${k[0]}`, k[1], k[2], k[0], () => pick(k[0]))
        : h("hr", { class: "rr-menu-line", role: "separator" }))),
      option ? item("rr-insert-nothing", "Nothing", "a blank option: the whole One of can be left out", "nothing",
        () => { closeMenu(); option.nothing(); }) : null);
    document.body.append(menu);
    position(menu, anchor.getBoundingClientRect());
    menu.querySelector("button").focus();
    els.menu = menu;
    els.menuAnchor = anchor;
  }
  /** A group as listed for "same text again": its number then its name, or that it captures nothing yet. */
  function groupLabel(x) {
    return x.captured ? `group ${x.n}${x.group.name ? ` “${x.group.name}”` : ""}` : "group (captures nothing yet)";
  }

  /** Which group should "same text again" repeat? Every group, in the order they are defined. */
  function openRefMenu(anchor, onPick) {
    closeMenu();
    const menu = h("div", { class: "rr-menu rr-ref-menu", role: "menu", "data-testid": "rr-ref-menu" },
      h("div", { class: "rr-menu-title" }, "Same text as which group?"),
      RR.groupsInOrder(pattern).map((x) => h("button", { type: "button", role: "menuitem", "data-testid": "rr-ref-choice", "data-id": x.group.id,
        onmouseenter: () => lightGroup(x.group.id, true), onmouseleave: () => lightGroup(x.group.id, false),
        onclick: () => { lightGroup(x.group.id, false); closeMenu(); onPick(x.group); } },
      h("span", { class: "rr-menu-words" }, h("strong", {}, groupLabel(x)),
        h("span", {}, `${RR.describe(x.group.items) || "empty"}${x.captured ? "" : ": picking it makes it capture"}`)))));
    document.body.append(menu);
    position(menu, anchor.getBoundingClientRect());
    const first = menu.querySelector("button");
    if (first) first.focus();
    els.menu = menu;
    els.menuAnchor = anchor;
  }

  /** A group that a "same text again" points at must capture: a plain one becomes a numbered capture. */
  function capture(g) { if (g && !g.name && !g.capture && !g.look) g.capture = true; }

  function closeMenu() { if (els.menu) { els.menu.remove(); els.menu = null; els.menuAnchor = null; } }

  /** When what is under a menu scrolls, the menu follows its + (or button); once that is out of sight it closes. */
  function followMenu() {
    if (!els.menu) return;
    const a = els.menuAnchor;
    if (!a || !a.isConnected) { closeMenu(); return; }
    const r = a.getBoundingClientRect();
    const views = [a.closest(".rr-canvas"), a.closest(".rr-col")].filter(Boolean).map((e) => e.getBoundingClientRect());
    views.push({ top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth });
    if (views.some((v) => r.bottom < v.top || r.top > v.bottom || r.right < v.left || r.left > v.right)) closeMenu();
    else position(els.menu, r);
  }

  // --- the piece editor --------------------------------------------------------------------------
  const REPEATS = [
    ["once", "once"], ["optional", "optional (can be left out)"], ["exactly", "exactly …"], ["between", "between … and …"],
    ["atleast", "at least …"], ["any", "any number, or none"]];

  /** Change how a piece repeats to another kind (REPEATS), keeping its numbers where they still fit. */
  function setRepeatKind(n, k) {
    change(() => {
      if (k === "once") Object.assign(n, { min: 1, max: 1 });
      if (k === "optional") Object.assign(n, { min: 0, max: 1 });
      if (k === "any") Object.assign(n, { min: 0, max: null });
      if (k === "exactly") { const v = n.max !== null && n.max > 1 ? n.max : 4; Object.assign(n, { min: v, max: v }); }
      if (k === "between") Object.assign(n, { min: Math.max(1, n.min), max: Math.max(n.min + 2, 3) });
      if (k === "atleast") Object.assign(n, { min: Math.max(1, n.min), max: null });
      if (n.min === n.max) delete n.lazy;
    });
  }

  function repeatKind(n) {
    if (n.min === 1 && n.max === 1) return "once";
    if (n.min === 0 && n.max === 1) return "optional";
    if (n.min === 0 && n.max === null) return "any";
    if (n.max === null) return "atleast";
    return n.min === n.max ? "exactly" : "between";
  }

  function num(value, onInput, testid) {
    return h("input", { type: "number", min: 0, max: 999, value: String(value), class: "rr-num", "data-testid": testid,
      oninput: (e) => { const v = Math.max(0, Math.min(999, parseInt(e.target.value, 10) || 0)); onInput(v); } });
  }

  function repeatEditor(n) {
    const kind = repeatKind(n);
    const sel = h("select", { "data-testid": "rr-repeat-kind", onchange: (e) => {
      setRepeatKind(n, e.target.value);
      openEditor();
    } }, REPEATS.map(([v, l]) => h("option", { value: v, selected: v === kind }, l)));
    const fields = [];
    if (kind === "exactly") fields.push(num(n.min, (v) => change(() => Object.assign(n, { min: Math.max(1, v), max: Math.max(1, v) }), `n-${n.id}`), "rr-count"), " times");
    if (kind === "between") fields.push(num(n.min, (v) => change(() => { n.min = v; if (n.max < v) n.max = v; }, `min-${n.id}`), "rr-min"), " and ",
      num(n.max, (v) => change(() => { n.max = Math.max(v, n.min, 1); }, `max-${n.id}`), "rr-max"), " times");
    if (kind === "atleast") fields.push(num(n.min, (v) => change(() => { n.min = v; }, `al-${n.id}`), "rr-min"), " times");
    const lazy = n.min !== n.max ? h("label", { class: "rr-check", title: "Lazy (*? +? {1,5}?): the regex takes as few as it can. Which values match stays the same; in a longer text it can change which part is picked, and so what a group saves." },
      h("input", { type: "checkbox", checked: !!n.lazy, "data-testid": "rr-lazy", onchange: (e) => change(() => { if (e.target.checked) n.lazy = true; else delete n.lazy; }) }),
      "as few as possible") : null;
    return h("div", { class: "rr-field rr-field-repeat" }, h("label", {}, "How many times"), h("div", { class: "rr-row rr-nowrap" }, sel, ...fields), lazy);
  }

  /** Fill the selected-piece pane. `focus`: put the cursor in its first text box (when a piece has just been picked). */
  function openEditor(focus) {
    const r = rangeAt();
    if (r) {
      els.editor.dataset.for = `range:${range.join(",")}`;
      els.editor.replaceChildren(
        h("div", { class: "rr-editor-head" }, h("strong", { class: "rr-kind rr-kind-group" }, `${r.count} pieces`),
          h("span", { class: "rr-desc" }, RR.describe(r.nodes)),
          h("button", { type: "button", class: "rr-close", title: "Deselect (Esc)", onclick: () => select(null) }, "×")),
        h("div", { class: "rr-editor-body" },
          h("p", { class: "rr-hint" }, "Group them to make them optional or repeat them together. Shift+click another piece to change the run."),
          RR.mergeText(r.nodes) ? h("p", { class: "rr-hint", "data-testid": "rr-merge-text-hint" }, `Merge into text: “${RR.mergeText(r.nodes).text}”.`) : null,
          h("p", { class: "rr-hint", "data-testid": "rr-merge-hint" }, charsHint(r.nodes, "Merge into characters:")),
          h("div", { class: "rr-field" }, h("label", {}, "As regex"), h("code", { class: "rr-frag" }, RR.toRegexBody(r.nodes) || "(nothing)"))),
        h("div", { class: "rr-row rr-actions rr-icon-actions" },
          iconButton("rr-group-them", "Group them", "make them one piece, to make optional or repeat together", groupSelection, ICONS.group(), "group"),
          iconButton("rr-merge-text", "Merge into text", RR.mergeText(r.nodes)
              ? `one text piece, “${RR.mergeText(r.nodes).text}”` : "only text pieces, each a fixed number of times, can be merged into text",
            () => mergeText(r.list, r.index, r.count), ICONS.text(), "into text", { disabled: !RR.mergeText(r.nodes) }),
          iconButton("rr-merge-chars", "Merge into characters", charsHint(r.nodes, "merge them into"),
            () => toChars(r.list, r.index, r.count), ICONS.chars(), "into characters", { disabled: !RR.charsSpan(r.nodes) }),
          h("span", { class: "rr-spacer" }),
          iconButton("rr-delete", "Delete them", "remove these pieces", removeRange, ICONS.del(true), "delete", { class: "rr-small rr-icon-btn rr-icon-stack rr-danger" })));
      return;
    }
    const at = selected && RR.find(pattern.items, selected);
    if (!at) {
      els.editor.replaceChildren(h("p", { class: "rr-hint", "data-testid": "rr-editor-empty" },
        "Nothing selected. Click a piece in the diagram to change it, or a grey + to add one."));
      return;
    }
    const n = at.node;
    const body = [];
    if (n.type === "text") {
      body.push(h("div", { class: "rr-field" }, h("label", { for: "rr-text" }, "Text"),
        h("input", { id: "rr-text", type: "text", value: n.text, spellcheck: false, autocomplete: "off", "data-testid": "rr-text",
          placeholder: "e.g. loc", oninput: (e) => { change(() => { n.text = e.target.value; }, `text-${n.id}`); updateTextActions(n); },
          // Delete in an empty box removes the piece (it was probably added by mistake)
          onkeydown: (e) => { if (e.key === "Delete" && !e.target.value) { e.preventDefault(); removeSelected(); } } }),
        h("small", {}, "Matched exactly, letter for letter (case matters).")));
      const specials = Array.from(new Set(Array.from(n.text).filter(RR.isSpecial)));
      if (RR.isCodePiece(n)) {
        // one special character: its code can be typed (2022 for •)
        const c = RR.charInfo(n.text);
        body.push(h("div", { class: "rr-field" }, h("label", { for: "rr-code" }, "Character code"),
          h("div", { class: "rr-row rr-nowrap" }, "U+", h("input", { id: "rr-code", type: "text", value: c.code.slice(2), class: "rr-code-input", spellcheck: false,
            autocomplete: "off", "data-testid": "rr-code", oninput: (e) => {
              const v = e.target.value.trim().replace(/^(?:U\+|0x|\\u)/i, "");
              const ok = /^[0-9a-f]{1,6}$/i.test(v) && parseInt(v, 16) <= 0x10ffff && !(parseInt(v, 16) >= 0xd800 && parseInt(v, 16) <= 0xdfff);
              e.target.classList.toggle("rr-invalid", !ok);
              if (ok) change(() => { n.text = String.fromCodePoint(parseInt(v, 16)); }, `code-${n.id}`);
            } })),
          h("small", { "data-testid": "rr-code-hint" }, `${c.shown}${c.name ? ` (${c.name})` : ""}, written ${RR.charEscape(n.text)} in the regex.`)));
      } else if (specials.length) {
        body.push(h("p", { class: "rr-hint", "data-testid": "rr-code-hint" }, `Special characters, written as codes: ${specials.map((ch) => {
          const c = RR.charInfo(ch); return `${c.shown} ${c.code}${c.name ? ` ${c.name}` : ""} (${RR.charEscape(ch)})`; }).join(", ")}.`));
      }
      body.push(h("div", { class: "rr-field" }, h("label", {}, "Change"),
        h("div", { class: "rr-row" },
          iconButton("rr-split-cursor", "Split at cursor", "Cut the text where the cursor is in the box above; selected letters become a piece of their own",
            () => splitAtCursor(n), [mini("text", "ab"), h("span", { class: "rr-mini-caret" }), mini("text", "cd")], "at cursor"),
          iconButton("rr-split-parts", "Split into parts", "Cut between letters, digits and other characters: loc-01 becomes loc, - and 01",
            () => splitText(n, RR.textBreaks(n.text)), [mini("text", "ab"), mini("text", "-"), mini("text", "01")], "into parts"),
          iconButton("rr-to-chars", "Convert to characters", "Any characters of the kinds in the text instead of exactly these, as many as it has",
            () => textToChars(n), [mini("text", "a1"), h("span", { class: "rr-mini-arrow" }, "→"), mini("alnum", "a–z0–9")], "to characters")),
        h("small", { "data-testid": "rr-to-chars-hint" }, "")));
    } else if (n.type === "chars") {
      const box = (key, label) => h("label", { class: "rr-check" }, h("input", { type: "checkbox", checked: n[key], "data-testid": `rr-${key}`,
        onchange: (e) => { change(() => { n[key] = e.target.checked; }); openEditor(); } }), label);
      // hex: the letters a–f, kept in its extra characters (shown here as a box of its own, not in "also these")
      const hex = HEX.every((c) => n.extra.includes(c));
      const notHex = (t) => Array.from(t).filter((c) => !HEX.includes(c)).join("");
      body.push(h("div", { class: "rr-field" }, h("label", {}, "Allowed characters"),
        box("lower", "lowercase letters a–z"), box("upper", "UPPERCASE letters A–Z"), box("digits", "digits 0–9"),
        h("label", { class: "rr-check rr-check-sub", title: n.lower ? "a–z already includes a–f" : "With digits 0–9: hexadecimal, [0-9a-f]" },
          h("input", { type: "checkbox", checked: hex || n.lower, disabled: n.lower, "data-testid": "rr-hex",
            onchange: (e) => { const on = e.target.checked; change(() => { n.extra = on ? notHex(n.extra) + HEX.join("") : notHex(n.extra); }); openEditor(); } }),
          "hex letters a–f", n.digits ? h("small", {}, " (with 0–9: hex)") : null),
        h("label", { class: "rr-check" }, "also these: ", h("input", { type: "text", value: hex ? notHex(n.extra) : n.extra, class: "rr-extra", spellcheck: false,
          "data-testid": "rr-extra", placeholder: "e.g. -_.", oninput: (e) => {
            const keep = HEX.every((c) => n.extra.includes(c));
            change(() => { n.extra = keep ? notHex(e.target.value) + HEX.join("") : e.target.value; }, `extra-${n.id}`);
          } })),
        h("label", { class: "rr-check" }, h("input", { type: "checkbox", checked: !!n.not, "data-testid": "rr-not",
          onchange: (e) => change(() => { n.not = e.target.checked; }) }), "anything except these"),
        h("small", {}, n.not ? "Each position is any character that is not one of these." : "Each position is one of these characters.")),
        h("div", { class: "rr-field" }, h("label", {}, "Optional"), h("label", { class: "rr-check" }, h("input", { type: "checkbox", checked: charsOptional(n), "data-testid": "rr-chars-optional",
          onchange: (e) => setCharsOptional(n, e.target.checked) }), "it can be left out"),
        h("small", {}, optionalShell(n) ? `None, or ${repeatLabel(n.min, n.max).replace(/ times?$/, "")} of them.`
          : n.min === 0 ? "It can take no characters at all." : "Tick to let the whole run be left out (none, or as many as set below).")));
    } else if (n.type === "raw") {
      body.push(h("div", { class: "rr-field" }, h("label", { for: "rr-raw" }, "Regex, kept as written"),
        h("input", { id: "rr-raw", type: "text", value: n.re, spellcheck: false, autocomplete: "off", class: "rr-mono-input", "data-testid": "rr-raw",
          oninput: (e) => change(() => { n.re = e.target.value; }, `raw-${n.id}`) }),
        h("small", {}, `${RR.rawMeaning(n.re)}. This page has no piece for it, so it is used as it is.`)));
    } else if (n.type === "edge") {
      body.push(h("div", { class: "rr-field" }, h("label", {}, "Place"),
        h("select", { "data-testid": "rr-edge", onchange: (e) => { change(() => { n.at = e.target.value; }); openEditor(); } },
          Object.entries(RR.EDGES).map(([k, v]) => h("option", { value: k, selected: n.at === k }, `${v[1]} (${v[0]})`))),
        h("small", {}, "Matches no characters: only where it is in the text.")));
    } else if (n.type === "ref") {
      const groups = RR.groupsInOrder(pattern);
      body.push(h("div", { class: "rr-field" }, h("label", {}, "Same text as"),
        groups.length
          ? h("select", { "data-testid": "rr-ref-to", onchange: (e) => {
            const g = groups.find((x) => x.group.id === e.target.value);
            change(() => { capture(g && g.group); n.to = e.target.value; });
            openEditor(false); // the numbers may have moved up
          } },
            RR.refTarget(pattern, n) ? null : h("option", { value: "", selected: true }, "(a group that has been removed)"),
            groups.map((x) => h("option", { value: x.group.id, selected: n.to === x.group.id },
              `${groupLabel(x)}: ${RR.describe(x.group.items) || "empty"}`)))
          : h("span", { class: "rr-hint" }, "There is no group yet: put pieces in a group first."),
        h("small", {}, "Matches exactly the characters that group matched, e.g. the same quote mark at both ends.")));
    } else if (n.type === "any") {
      body.push(h("p", { class: "rr-hint" }, "Any single character: letters, digits, symbols or spaces."));
    } else if (n.type === "group") {
      const looks = [["", "a group"], ...Object.entries(RR.LOOKS).map(([k, v]) => [k, `a check: ${v[1]} …`])];
      body.push(h("div", { class: "rr-field" }, h("label", {}, "This is"),
        h("select", { "data-testid": "rr-look", onchange: (e) => { change(() => { n.look = e.target.value || undefined; if (n.look) { n.min = 1; n.max = 1; delete n.name; } }); openEditor(); } },
          looks.map(([v, l]) => h("option", { value: v, selected: (n.look || "") === v }, l)))));
      if (!n.look) body.push(h("div", { class: "rr-field" }, h("label", { for: "rr-group-name" }, "Save as (capture name)"),
        h("input", { id: "rr-group-name", type: "text", value: n.name || "", spellcheck: false, autocomplete: "off", placeholder: "e.g. tenant_name",
          "data-testid": "rr-group-name", oninput: (e) => {
            const v = e.target.value.trim();
            e.target.classList.toggle("rr-invalid", !RR.validName(v));
            if (RR.validName(v)) change(() => { if (v) n.name = v; else delete n.name; }, `gname-${n.id}`);
          } }),
        h("small", {}, "Optional. Letters, digits and _; in AzureAnon this is the category the match is added to.")));
      body.push(h("p", { class: "rr-hint" }, n.items.length
        ? `${n.items.length} piece${n.items.length === 1 ? "" : "s"} matched one after another, as one unit: make the group optional or repeat it below. Use its + points in the diagram to add more.`
        : "An empty group: use its + in the diagram to add pieces to it."));
    } else {
      body.push(h("div", { class: "rr-field" }, h("label", {}, "Options"),
        h("ol", { class: "rr-options" }, n.options.map((o, i) => h("li", {},
          h("span", {}, RR.describe(o) || "nothing (so it can be left out)",
            ...RR.coveredOptions(n).filter((c) => c.index === i).map((c) => h("span", { class: "rr-covered-note", "data-testid": "rr-covered-note",
              title: coveredWords(n, c) }, ` ! also matched by option ${c.by.map((j) => j + 1).join(", ")}`))),
          h("button", { type: "button", class: "rr-small", title: "Remove this option", "data-testid": "rr-remove-option",
            onclick: () => removeOption(n, o, () => openEditor(false)) }, "✕")))),
        h("div", { class: "rr-row" },
          h("button", { type: "button", class: "rr-small", onclick: (e) => addOption(n, e.currentTarget) }, "+ Add option"),
          h("button", { type: "button", class: "rr-small", title: "An empty option means the whole choice can be left out",
            onclick: () => { change(() => n.options.push([])); openEditor(false); } }, "+ Add “nothing”")),
        h("small", {}, "Edit an option in the diagram: click its pieces, or its + to add more."),
        h("div", { class: "rr-row" }, h("button", { type: "button", class: "rr-small", "data-testid": "rr-choice-to-chars", disabled: !RR.charsSpan([n]),
          onclick: () => toChars(at.list, at.index, 1) }, "Convert to characters")),
        h("small", { "data-testid": "rr-choice-to-chars-hint" }, charsHint([n], "Convert to")),
        h("div", { class: "rr-row" }, pullOutItems(n, (label, words, act, testid, disabled) => h("button", { type: "button", class: "rr-small",
          "data-testid": `${testid}-button`, disabled: !!disabled, title: words, onclick: act }, label)))));
    }
    if (!RR.fixed(n)) body.push(repeatEditor(n));
    body.push(h("div", { class: "rr-field" }, h("label", { for: "rr-note" }, "Comment"),
      h("textarea", { id: "rr-note", rows: 2, spellcheck: true, class: "rr-note-input", "data-testid": "rr-note-input",
        placeholder: "optional: shown over the piece",
        oninput: (e) => change(() => { const v = e.target.value.trim(); if (v) n.note = e.target.value; else delete n.note; }, `note-${n.id}`) },
      n.note || "")));
    const frag = RR.nodeRegex(n);
    body.push(h("div", { class: "rr-field" }, h("label", {}, "As regex"), h("code", { class: "rr-frag", "data-testid": "rr-fragment" }, frag || "(matches nothing yet)")));
    const titles = { text: "Text", chars: "Characters", any: "Any character", choice: "One of", group: n.look ? "Check" : n.name ? "Named group" : n.capture ? `Group ${nums.get(n.id) || ""} (captured)` : "Group",
      raw: "Regex", edge: "Start / end", ref: "Same text again" };
    els.editor.replaceChildren(
      h("div", { class: "rr-editor-head" }, h("strong", { class: `rr-kind rr-kind-${n.type}` }, titles[n.type]),
        h("span", { class: "rr-desc" }, RR.describeNode(n)),
        h("button", { type: "button", class: "rr-close", title: "Deselect (Esc)", onclick: () => select(null) }, "×")),
      h("div", { class: "rr-editor-body" }, ...body),
      h("div", { class: "rr-row rr-actions rr-icon-actions" },
        iconButton("rr-move-left", "Move left", "swap it with the piece before it", () => move(-1), ICONS.moveLeft(), "move left", { disabled: at.index === 0 }),
        iconButton("rr-move-right", "Move right", "swap it with the piece after it", () => move(1), ICONS.moveRight(), "move right", { disabled: at.index === at.list.length - 1 }),
        n.type === "group"
          ? iconButton("rr-ungroup", "Ungroup", "put its pieces back in line", ungroup, ICONS.ungroup(), "ungroup")
          : iconButton("rr-group-them", "Put in a group", "Shift+click another piece to group several", groupSelection, ICONS.group(), "group"),
        h("span", { class: "rr-spacer" }),
        iconButton("rr-delete", "Delete", "remove this piece", removeSelected, ICONS.del(false), "delete", { class: "rr-small rr-icon-btn rr-icon-stack rr-danger" })));
    // only a Text piece takes the cursor: for others, keys like Delete should act on the piece
    if (n.type === "text") updateTextActions(n);
    const first = n.type === "text" ? els.editor.querySelector("#rr-text") : null;
    if (focus && first) first.focus();
  }

  /** After any change: the pane follows the selection (a deleted piece leaves nothing selected), and its live
      description and regex follow the piece. */
  function refreshEditor() {
    if (!els.editor) return;
    if (range.length) {
      if (rangeAt()) { if (els.editor.dataset.for !== `range:${range.join(",")}`) openEditor(false); return; }
      range = []; // pieces of the run have gone
    }
    const at = selected && RR.find(pattern.items, selected);
    if (!at) {
      if (selected || !els.editor.querySelector("[data-testid=rr-editor-empty]")) { selected = null; openEditor(false); }
      return;
    }
    if (els.editor.dataset.for !== selected) { els.editor.dataset.for = selected; openEditor(false); }
    const desc = els.editor.querySelector(".rr-desc");
    if (desc) desc.textContent = RR.describeNode(at.node);
    const frag = els.editor.querySelector(".rr-frag");
    if (frag) frag.textContent = RR.nodeRegex(at.node) || "(matches nothing yet)";
  }

  /** Put a floating element under a rectangle (or above it if there is no room), inside the window. */
  function position(el, r, belowOnly) {
    el.style.left = "0px"; el.style.top = "0px";
    const b = el.getBoundingClientRect();
    let left = Math.min(Math.max(8, r.left), window.innerWidth - b.width - 8);
    let top = r.bottom + 8;
    if (!belowOnly && top + b.height > window.innerHeight - 8 && r.top - b.height - 8 > 8) top = r.top - b.height - 8;
    el.style.left = `${left + window.scrollX}px`;
    el.style.top = `${top + window.scrollY}px`;
  }

  /** Draw a pasted regex. */
  function explain() {
    const { pattern: built, notes, error, source } = RR.parse(els.input.value);
    els.inputError.textContent = error || "";
    els.inputError.hidden = !error;
    els.inputSame.textContent = "";
    if (!built) { els.notes.replaceChildren(...notes.map((n) => h("li", {}, n))); return; }
    change(() => { pattern = built; });
    select(null);
    els.diagram.scrollTo(0, 0); // a new diagram: start at its beginning
    els.notes.replaceChildren(...notes.map((n) => h("li", {}, n)));
    const back = RR.toRegex(built);
    els.inputSame.textContent = back === source ? "The diagram gives back the same regex." : `The diagram writes it as ${back}`;
  }

  function learn() {
    const values = els.input.value.split(/\r?\n/);
    const { pattern: built, notes, delimiters } = RR.infer(values);
    els.inputError.hidden = true;
    els.inputSame.textContent = "";
    if (!built.items.length) { els.notes.replaceChildren(h("li", {}, notes[0])); return; }
    change(() => { built.name = pattern.name; pattern = built; });
    select(null);
    const keys = new Set(delimiters.map((d) => d.text));
    els.notes.replaceChildren(...notes.map((n) => h("li", keys.has(n) ? { class: "rr-note-key", "data-testid": "rr-delimiter" } : {}, n)));
    // show them against the new pattern
    els.tryInput.value = values.map((v) => v.trim()).filter((v) => v).join("\n");
    showTab("try");
    renderTry();
  }

  // --- the divider between the columns ---------------------------------------------------------------
  const SPLIT_STORE = "rr-left-w-v1", LEFT_DEFAULT = 360, LEFT_MIN = 280;
  const leftMax = () => Math.max(LEFT_MIN, Math.round(document.querySelector(".rr-layout").clientWidth * 0.6));

  function setLeft(w, keep) {
    const v = Math.round(Math.min(leftMax(), Math.max(LEFT_MIN, w)));
    document.querySelector(".rr-layout").style.setProperty("--left-w", `${v}px`);
    const sp = document.getElementById("rr-splitter");
    sp.setAttribute("aria-valuenow", String(v));
    sp.setAttribute("aria-valuemin", String(LEFT_MIN));
    sp.setAttribute("aria-valuemax", String(leftMax()));
    if (keep) { try { localStorage.setItem(SPLIT_STORE, String(v)); } catch (_) { /* private mode */ } }
    render(); // the diagram's room has changed
  }

  function initSplitter() {
    const sp = document.getElementById("rr-splitter");
    const layout = document.querySelector(".rr-layout");
    let saved = NaN;
    try { saved = parseInt(localStorage.getItem(SPLIT_STORE), 10); } catch (_) { /* ignore */ }
    if (saved) layout.style.setProperty("--left-w", `${Math.max(LEFT_MIN, saved)}px`);
    sp.setAttribute("aria-valuenow", String(saved || LEFT_DEFAULT));
    let frame = 0;
    sp.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      sp.setPointerCapture(e.pointerId);
      sp.classList.add("rr-dragging-split");
      document.body.classList.add("rr-resizing");
      // the column's width when the drag started, plus how far the pointer has moved
      const w0 = document.querySelector(".rr-col-left").getBoundingClientRect().width, x0 = e.clientX;
      const move = (ev) => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => setLeft(w0 + ev.clientX - x0, false));
      };
      const up = (ev) => {
        sp.removeEventListener("pointermove", move);
        sp.removeEventListener("pointerup", up);
        cancelAnimationFrame(frame);
        sp.classList.remove("rr-dragging-split");
        document.body.classList.remove("rr-resizing");
        setLeft(w0 + ev.clientX - x0, true);
      };
      sp.addEventListener("pointermove", move);
      sp.addEventListener("pointerup", up);
    });
    sp.addEventListener("dblclick", () => {
      try { localStorage.removeItem(SPLIT_STORE); } catch (_) { /* ignore */ }
      layout.style.removeProperty("--left-w");
      sp.setAttribute("aria-valuenow", String(LEFT_DEFAULT));
      render();
    });
    sp.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 64 : 16;
      const now = document.querySelector(".rr-col-left").getBoundingClientRect().width;
      if (e.key === "ArrowLeft") { e.preventDefault(); setLeft(now - step, true); }
      if (e.key === "ArrowRight") { e.preventDefault(); setLeft(now + step, true); }
    });
  }

  function showTab(name) {
    for (const t of ["examples", "try"]) {
      document.getElementById(`rr-tab-${t}`).setAttribute("aria-selected", String(t === name));
      document.getElementById(`rr-panel-${t}`).hidden = t !== name;
    }
  }

  // --- download: the page as one HTML file --------------------------------------------------------
  /** The page with its style sheet and scripts written into it: one file that works offline. Only when served over
      http(s): from a file it is already saved (and a file cannot fetch its neighbours). */
  async function singleFile() {
    const get = async (url) => {
      const r = await fetch(url, { cache: "no-cache" });
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.text();
    };
    let html = await get(location.href.split("#")[0]);
    const parts = [];
    html.replace(/<link rel="stylesheet" href="([^"]+)">|<script src="([^"]+)"><\/script>/g, (tag, css, js) => { parts.push({ tag, css, js }); return tag; });
    for (const p of parts) {
      const text = await get(new URL(p.css || p.js, location.href));
      const inline = p.css ? `<style>\n${text.replace(/<\/style/gi, "<\\/style")}\n</style>` : `<script>\n${text.replace(/<\/script/gi, "<\\/script")}\n</script>`;
      html = html.replace(p.tag, () => inline);
    }
    return html;
  }

  // --- export as SVG ------------------------------------------------------------------------------------------

  const SVG_STYLE = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-opacity", "stroke-linecap",
    "stroke-linejoin", "opacity", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "paint-order"];

  /** The diagram laid out for `maxWidth` and cut into pages at most `pageH` tall (0: one page), between rows where it
      can be. Standalone SVG text for each page: no buttons, the styles written on each element. */
  function exportSvg(maxWidth, pageH) {
    const { svg, width, height, lay } = drawDiagram(maxWidth, 1);
    svg.querySelectorAll(".rr-plus, .rr-add-option, .rr-remove-option, .rr-choice-edit, .rr-covered, .rr-ghost, .rr-repeat-steps").forEach((e) => e.remove()); // the editing controls
    // the page's styles, written on each element (a file has no style sheet): drawn in a hidden canvas to read them
    const host = h("div", { class: "rr-canvas", style: "position:fixed;left:-99999px;top:0;visibility:hidden" });
    host.append(svg); document.body.append(host);
    for (const e of [svg, ...svg.querySelectorAll("*")]) {
      const cs = getComputedStyle(e);
      e.setAttribute("style", SVG_STYLE.map((k) => `${k}:${cs.getPropertyValue(k)}`).join(";"));
      for (const a of ["data-testid", "tabindex", "role", "aria-label"]) e.removeAttribute(a);
    }
    const bg = getComputedStyle(els.diagram).backgroundColor;
    host.remove();
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    svg.insertBefore(s("rect", { x: 0, y: -1e5, width, height: 2e5, fill: bg && bg !== "rgba(0, 0, 0, 0)" ? bg : "#fff" }), svg.firstChild);
    // too wide still (pieces that cannot wrap narrower): drawn smaller to fit; the page length is at that size
    const k = Math.min(1, maxWidth / width), pageU = pageH / k;
    // where pages end: before a row that would not fit, or within a row taller than a page
    const cuts = [0];
    if (pageH > 0) {
      let top = 0;
      lay.forEach((row, r) => {
        const start = r ? lay[r - 1].bottom : 0, end = r === lay.length - 1 ? height : row.bottom;
        // a new page for a row that would fit on one; a row taller than a page carries on from where this page is
        if (end - top > pageU && start > top && end - start <= pageU) { top = start; cuts.push(top); }
        while (end - top > pageU) { top += pageU; cuts.push(top); }
      });
    }
    cuts.push(height);
    const out = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const y = cuts[i], ph = cuts[i + 1] - y;
      if (ph < 1) continue;
      Object.entries({ viewBox: `0 ${y} ${width} ${ph}`, width: Math.ceil(width * k), height: Math.ceil(ph * k) }).forEach(([k, v]) => svg.setAttribute(k, v));
      out.push(`<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}\n`);
    }
    return { pages: out, width: Math.ceil(width * k), height: Math.ceil(height * k), scale: k };
  }

  function initSvgExport() {
    const dialog = document.getElementById("rr-svgDialog"), wIn = document.getElementById("rr-svgWidth"),
      pIn = document.getElementById("rr-svgPage"), summary = document.getElementById("rr-svgSummary");
    const values = () => [Math.max(400, +wIn.value || 1000), Math.max(0, +pIn.value || 0)];
    const describe = () => {
      const [w, ph] = values(), r = exportSvg(w, ph);
      summary.textContent = `${r.width} × ${r.height} px` + (r.pages.length > 1 ? `, ${r.pages.length} pages` : ", one page") +
        (r.scale < 1 ? `; drawn at ${Math.round(r.scale * 100)}%, as some pieces cannot wrap narrower` : "");
      return r;
    };
    document.getElementById("rr-svgOpen").addEventListener("click", () => { describe(); dialog.showModal(); });
    wIn.addEventListener("input", describe); pIn.addEventListener("input", describe);
    dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
    document.getElementById("rr-svgGo").addEventListener("click", () => {
      const { pages } = describe();
      const name = (pattern.name || "regex-railroad").replace(/[^\w.-]+/g, "_");
      pages.forEach((text, i) => setTimeout(() => {
        const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
        const a = h("a", { href: url, download: pages.length > 1 ? `${name}-page-${i + 1}.svg` : `${name}.svg` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, i * 300)); // a moment apart: browsers may drop downloads started together
    });
  }

  function initDownload() {
    const button = document.getElementById("rr-download");
    if (!/^https?:$/.test(location.protocol)) return;
    button.hidden = false;
    button.addEventListener("click", async () => {
      const label = button.textContent;
      button.disabled = true;
      try {
        const url = URL.createObjectURL(new Blob([await singleFile()], { type: "text/html;charset=utf-8" }));
        const a = h("a", { href: url, download: `regex-railroad-v${RR.VERSION}.html` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        button.textContent = "✓ Saved";
      } catch (e) {
        button.textContent = "Download failed";
        button.title = String(e.message || e);
      }
      setTimeout(() => { button.textContent = label; button.disabled = false; }, 2000);
    });
  }

  // --- wiring ------------------------------------------------------------------------------------
  function init() {
    for (const id of ["diagram", "editor", "regex", "sentence", "whole", "name", "nameError", "examples", "tryInput", "tryOut", "undo", "redo",
      "preset", "new", "copy", "more", "input", "learnGo", "explainGo", "notes", "inputError", "inputSame",
      "zoomIn", "zoomOut", "zoomFit", "zoomReset", "zoomLevel", "mapOn", "minimap", "plainCols", "plainColsRow", "verbose", "copyVerbose"])
      els[id] = document.getElementById(`rr-${id}`);
    // Start from values or a regex: one box, a button for each (values, or a text file, can be dropped on it)
    els.learnGo.addEventListener("click", learn);
    els.explainGo.addEventListener("click", explain);
    els.input.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); explain(); } });
    els.input.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
    els.input.addEventListener("drop", async (e) => {
      const files = Array.from(e.dataTransfer.files || []);
      if (!files.length) return; // dropped text: the box takes it itself
      e.preventDefault();
      const texts = await Promise.all(files.map((f) => f.text()));
      els.input.value = (els.input.value ? els.input.value.replace(/\n?$/, "\n") : "") + texts.join("\n");
      learn();
    });
    for (const t of ["examples", "try"]) document.getElementById(`rr-tab-${t}`).addEventListener("click", () => showTab(t));
    initView();
    // a menu sits on the page, not in a column: when its column scrolls it follows, or closes once out of sight
    for (const col of document.querySelectorAll(".rr-col")) col.addEventListener("scroll", followMenu, { passive: true });
    initSplitter();
    els.new.addEventListener("click", () => { change(() => { pattern = RR.presets.Empty(); }); select(null); });
    els.whole.addEventListener("change", () => change(() => { pattern.whole = els.whole.checked; }));
    els.name.addEventListener("input", () => change(() => { pattern.name = els.name.value.trim(); }, "name"));
    els.tryInput.addEventListener("input", renderTry);
    els.more.addEventListener("click", renderExamples);
    els.undo.addEventListener("click", () => restore(undo, redo));
    els.redo.addEventListener("click", () => restore(redo, undo));
    for (const b of [els.copyVerbose, document.getElementById("rr-copyVerbose2")]) b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(RR.toVerbose(pattern)); b.textContent = "Copied"; }
      catch (_) { b.textContent = "Select and Ctrl+C"; }
      setTimeout(() => { b.textContent = "Copy"; }, 1500);
    });
    const vd = document.getElementById("rr-verboseDialog");
    document.getElementById("rr-openVerbose").addEventListener("click", () => {
      vd.querySelector("pre").replaceChildren(...Array.from(els.verbose.childNodes, (c) => c.cloneNode(true)));
      vd.showModal();
    });
    vd.addEventListener("click", (e) => { if (e.target === vd) vd.close(); });
    els.copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(RR.toRegex(pattern)); els.copy.textContent = "Copied"; }
      catch (_) { els.copy.textContent = "Select and Ctrl+C"; }
      setTimeout(() => { els.copy.textContent = "Copy"; }, 1500);
    });
    els.preset.append(...Object.keys(RR.presets).filter((k) => k !== "Empty").map((k) => h("option", { value: k }, k)));
    els.preset.addEventListener("change", () => {
      const make = RR.presets[els.preset.value];
      els.preset.value = "";
      if (make) { change(() => { pattern = make(); }); select(null); }
    });
    for (const e of document.querySelectorAll("[data-testid=rr-version], [data-testid=rr-about-version]")) e.textContent = `v${RR.VERSION}`;
    document.querySelector("[data-testid=rr-logo]").src = document.querySelector("link[rel=icon]").href; // one picture for both
    initDownload();
    initSvgExport();
    els.plainCols.addEventListener("change", () => { renderExamples(); renderTry(); });
    // Help: the About & help dialog (Escape or a click outside it closes it)
    const about = document.getElementById("rr-about");
    document.getElementById("rr-help").addEventListener("click", () => {
      about.showModal();
      about.scrollTop = 0;
      about.querySelector("[data-testid=rr-about-close]").focus({ preventScroll: true });
    });
    about.addEventListener("click", (e) => { if (e.target === about) about.close(); });
    document.addEventListener("keydown", (e) => {
      if (document.querySelector("dialog[open]")) return; // a dialog has the keys (Delete must not remove a piece behind it)
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (e.key === "Escape") { closeMenu(); select(null); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); restore(e.shiftKey ? redo : undo, e.shiftKey ? undo : redo); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !typing) { e.preventDefault(); restore(redo, undo); }
      else if ((e.key === "Delete" || e.key === "Backspace") && selected && !typing) { e.preventDefault(); removeSelected(); }
    });
    document.addEventListener("mousedown", (e) => { if (els.menu && !els.menu.contains(e.target)) closeMenu(); });
    window.addEventListener("resize", () => render());
    render();
    document.body.dataset.ready = "true";
  }

  RR.ui = {
    exportSvg, get pattern() { return pattern; }, select, render };
  document.addEventListener("DOMContentLoaded", init);
})(window.RR);
