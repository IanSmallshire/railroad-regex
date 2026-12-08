# Experiments

Ideas tried out on their own pages before anything goes into the app. Nothing here is built into
`dist/azureanon.html`. `./serve.sh` serves them at `/experiments/<name>/`; each page also opens straight from disk.

## railroad: build a regex from a diagram

`railroad/index.html`: design a naming pattern as a railroad diagram, without writing regex.

- The track runs from **start** (left) to **end** (right). Click a grey **+** to add a piece there:
  **Text** (exact letters), **One of…** (choose between options; each option is its own little track, and the
  grey **+ option** branch adds another), **Characters** (a–z, A–Z, 0–9 and/or extra characters) or **Any character**.
- Click a piece to edit it in plain words: its text or characters, and **how many times** (once, optional, exactly N,
  between N and M, at least N, any number). The popup shows the regex for that piece as context; optional pieces get a
  bypass line over them and repeated ones a loop under them.
- Below the diagram: the pattern in words, the regex (whole value or anywhere; an optional capture name, which in
  AzureAnon would be the category), random examples it matches, and a box to try your own values.
- Undo / redo (Ctrl+Z / Ctrl+Y), Delete removes the selected piece, and the pattern is kept in local storage.

Tests: `tests/experiments/test_railroad.py`.
