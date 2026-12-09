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
- **Explain a regex**: paste a regex (plain, or `/…/flags` as written in code) and **Draw this regex** (or Enter).
  It is drawn as a diagram you can then change, with notes on what each unusual part means. Named groups
  `(?<name>…)` become a group "saved as name" (its name can be changed or cleared in the Selected piece pane);
  look-arounds `(?=…)` `(?!…)` `(?<=…)` `(?<!…)` become a dashed orange "check" group that matches no characters;
  `[^…]`, `\w`, `\d`, `\s` and ranges like `a-f` become Characters. What has no piece of its own (`\b`, `\1`,
  inline flags …) is kept as a grey Regex piece, written as it was. The pane says whether the diagram gives back
  the same regex, or how it writes it (`\d` as `[0-9]`, for example). An invalid regex is reported and the diagram
  left alone.
- **From examples**: paste or drop real values (one per line, or a text file) and **Build diagram from these**. Each
  value is cut into runs of letters, runs of digits and the delimiters between them. Values with the same runs line up
  run by run whatever their delimiters, so a delimiter some values leave out becomes **optional** (not a second copy of
  the diagram), and the notes start with a summary such as *Delimiter "-": mandatory in 4 places; optional in 1 place*.
  A run that never changes becomes text, one with a few repeating values becomes "one of", and one that varies becomes
  characters of the kinds seen, keeping any character that is in the same place in every value and a shared start or
  end. Runs never split by a delimiter that repeat as a whole (`a10`, `t9r4`) stay one "one of". Values whose runs
  differ become options. Undo brings the old diagram back.
- Every option of a One of has a red × at its end that removes the whole option (removing the last one removes the
  One of); an empty ("nothing") option has one too.
- **Groups** treat several pieces as one, so they can be made optional or repeated together (e.g. `(?:-[0-9]{2})?`).
  Shift+click a second piece to select the run between them (on the same track), then **Group them**; or use
  **Put in a group** on one piece, or add an empty **Group** from a **+**. A group is drawn in a teal frame with its own
  **+** points; **Ungroup** puts its pieces back in line.
- **Panes** can be moved: drag a title bar onto another pane (before or after it), or use ◀ ▶, and switch a pane
  between full and half width. The layout is kept; **Reset layout** puts it back.

Tests: `tests/experiments/test_railroad.py`.
- Layout: by default the **Selected piece** pane is one column on the left of the diagram, its settings in a label
  column and a value column. A pane's width button cycles one column → full row → the rest of its row (beside a
  one-column pane before it). **Reset layout** puts the panes back.
