# Experiments

Ideas tried out on their own pages before anything goes into the app. Nothing here is built into
`dist/azureanon.html`. `./serve.sh` serves them at `/experiments/<name>/`; each page also opens straight from disk.

## railroad: build a regex from a diagram

`railroad/index.html`: design a naming pattern as a railroad diagram, without writing regex.

- The track runs from **start** (left) to **end** (right). Click a grey **+** to add a piece there:
  **Text** (exact letters), **One of…** (choose between options; each option is its own little track, and the
  grey **+ option** branch adds another), **Characters** (a–z, A–Z, 0–9 and/or extra characters) or **Any character**.
- Click a piece to edit it in the **Selected piece** pane, in plain words: its text or characters, and **how many times** (once, optional, exactly N,
  between N and M, at least N, any number). The pane shows the regex for that piece as context; optional pieces get a
  bypass line over them and repeated ones a loop under them.
- Below the diagram: the pattern in words, the regex (whole value or anywhere; an optional capture name, which in
  AzureAnon would be the category), random examples it matches, and a box to try your own values.
- Undo / redo (Ctrl+Z / Ctrl+Y), Delete removes the selected piece, and the pattern is kept in local storage.
- **From examples**: paste or drop real values (one per line, or a text file) and **Build diagram from these**. Values
  are cut at separators and lined up part by part: a part that never changes becomes text, a part with a few repeating
  values becomes "one of", and a part that varies becomes characters of the kinds seen with the lengths seen (keeping
  a shared start or end, and splitting letters-then-digits like `app01`). Values with different separators become
  options. The notes under the button say what was found; Undo brings the old diagram back.
- An empty ("nothing") option in a One of group has a red × on its line to remove it.
- **Groups** treat several pieces as one, so they can be made optional or repeated together (e.g. `(?:-[0-9]{2})?`).
  Shift+click a second piece to select the run between them (on the same track), then **Group them**; or use
  **Put in a group** on one piece, or add an empty **Group** from a **+**. A group is drawn in a teal frame with its own
  **+** points; **Ungroup** puts its pieces back in line.
- **Panes** can be moved: drag a title bar onto another pane (before or after it), or use ◀ ▶, and switch a pane
  between full and half width. The layout is kept; **Reset layout** puts it back.

Tests: `tests/experiments/test_railroad.py`.
