# Railroad regex builder

Design a regex as a railroad diagram, without writing regex: build it piece by piece, from example values, or by
decoding an existing regex. A single offline page with no dependencies: open `index.html` straight from disk, or
`./serve.sh` to serve it on the LAN (port 9081). It was made for writing detection rules for AzureAnon, where a capture
name is the category a match is added to.

Tests: `uv sync && .venv/bin/python -m playwright install chromium && .venv/bin/python -m pytest`.

## The page

The page is laid out as:

```
+--------------+---------------------------------+
| Start        | Start from values or a regex    |
+--------------+---------------------------------+
| Selected     |                                 |
| piece        |            Diagram              |
+--------------+                                 |
| Regex +      |                                 |
| In words     |                                 |
+--------------+                                 |
| Examples /   |                                 |
| Try your own |                                 |
+--------------+---------------------------------+
```

The left and right columns **scroll on their own**: the diagram stays in view while you scroll down to the examples,
and a long diagram scrolls without moving the left column. On a narrow screen it is one column and the page scrolls.

- **Version** next to the title (and in Help), kept in step with `pyproject.toml`.
- **⬇ Download page** (top right, only when the page is served over http or https): saves `railroad-regex-vX.Y.Z.html`,
  one file with the style sheet and scripts written into it, which works offline when opened from disk. Your
  diagram is not included. From a file the button is hidden: it is already saved.
- The **favicon** (a track with a piece and a bypass) is an SVG inside the page, so a downloaded copy keeps it; a
  larger copy of it sits at the top left, before the title.
- **Help** (green, top right): who wrote it and why, the source and licence, and a short how-to. Escape or a click
  outside closes it.
- **Start**: **New** (an empty diagram), **Examples…** (ready-made patterns), Undo / Redo.
- **Start from values or a regex**: one box. Type or drop values and **Build from these values**, or paste a regex and
  **Decode this regex** (Ctrl+Enter). The notes on what was found appear under it.
- The **divider** between the left column and the diagram can be dragged (or focused and moved with the arrow keys;
  Shift for bigger steps). Its place is kept; double-click puts it back. The diagram re-wraps as it moves.
- **Selected piece** has a fixed height, the tallest its settings get (a named group with a repeat range), so the page
  does not jump as you click around; its settings are a label column and a value column.
- **Size**: the diagram is never drawn smaller than 1.15× (it used to be squeezed to fit the pane); when it is too long
  for the pane it **wraps into rows**: the track runs down from the end of a row, back to the left (with an arrow)
  and on into the next row. A narrower window gives more rows.
- **Wrapping inside groups**: a group or option too wide for the pane wraps into rows inside its frame. The track runs
  down from the end of a row and back to the left into the next one. After the last row it carries straight on to
  what follows, from that row; only where its two ends must be level (an option of a "one of", or a group that is
  optional or repeats, whose bypass or loop joins them) does it climb the right-hand side back to the first row. Only what does not fit is wrapped, from the outside
  in; a sequence with less than 400 units of room stays on one line (deep rows that narrow are harder to read than
  panning).
- **Moving around a big diagram**: the diagram has its own view, filling the rest of the right column. Drag the
  background with the mouse to pan (a click that does not move still selects), scroll as usual, **Ctrl+wheel** (or a
  trackpad pinch) to zoom around the pointer, or use **−** / **+**, **Fit width** and **100%**. When the diagram does
  not fit, a **map** of all of it sits in the corner with the part in view outlined: click or drag on it to go there
  (the "map" box hides it). An open + menu follows its + as the view moves, and closes once it is out of sight.
- **Colours**: each top-level piece of the diagram has a section colour, shown as a strip under it, as an underline
  under its part of the regex and behind the characters it matched in the examples and in Try your own. Hovering a
  section in the regex or a match lights it up in the diagram. The regex is also syntax coloured (classes, groups,
  repeats, escapes, alternatives, anchors).

- The track runs from **start** (left) to **end** (right). Click a grey **+** to add a piece there:
  **Text** (exact letters), **One of…** (choose between options; each option is its own little track, and the
  grey **+ option** branch adds another), **Characters** (a–z, A–Z, 0–9 and/or extra characters) or **Any character**;
  below a line, **Check…** (what must or must not come next or just before, matching no characters), **Start / end**
  (`^`, `$`, a word boundary `\b` or `\B`) and, once there is a group, **Same text again** (`\1`, `\k<name>`).
- **Same text again** is drawn as a pink dotted box ("same as group 1"), and a dotted line runs from it back to its
  group, which gets the same dotted pink frame and "group 1 (captured)" tab. Naming the group turns `\1` into
  `\k<name>`.
- A repeat can be made **as few as possible** (lazy: `*?`, `{1,5}?`): which values match stays the same, but in a
  longer text it can change which part is picked and so what a group saves. The loop says "fewest".
- A **Text** piece can be **split at the cursor** (selected letters become a piece of their own), **split into parts**
  (between letters, digits and other characters: `loc-01` becomes `loc`, `-`, `01`), or turned into **Characters** of
  the kinds it holds, as many as it has letters (`Ab-12` becomes `[a-zA-Z0-9-]{5}`). A repeated text that is split
  keeps repeating as a group.
- Click a piece to edit it in the **Selected piece** pane, in plain words: its text or characters, and **how many times** (once, optional, exactly N,
  between N and M, at least N, any number). The pane shows the regex for that piece as context; optional pieces get a
  bypass line over them and repeated ones a loop under them.
- Beside the diagram: the regex (whole value or anywhere; an optional capture name, which in AzureAnon would be the
  category) and the pattern in words; under them, random examples it matches and a box to try your own values.
- **Groups in the examples**: when the pattern has groups, the examples (and Try your own) are a table: the value,
  then a column for each group in the order they are defined, with what it matched in that value. A captured group's
  heading is the number it is referred to by and its name (`\2 subnet`); the pattern's capture name, if any, comes
  first (all of the match). A group that captures nothing has a column too, headed "group" (it has no number); the
  box under the tabs hides those. "–" means the group took no part in the match. Hovering a heading lights its group
  up in the diagram.
- **Same text again…** asks which group: every group, in the order they are defined, as "group 1", "group 2
  “subnet”" …, and those that capture nothing yet. Picking one of those makes it a numbered capture (one undo step).
  The Selected piece pane offers the same list to change it.
- Undo / redo (Ctrl+Z / Ctrl+Y), Delete removes the selected piece, and the pattern is kept in local storage.
- **Decode a regex**: paste a regex (plain, or `/…/flags` as written in code) and **Decode this regex** (or Ctrl+Enter).
  A regex written in **verbose form** (over several lines, or with `(?x)` or an `x` flag) has its spaces, line breaks
  and `# comments` left out first (inside `[ … ]`, and escaped as `\ ` or `\#`, they are characters). Python's
  `(?P<name>…)` and `(?P=name)` are read as `(?<name>…)` and `\k<name>`.
- **Export SVG…** (diagram toolbar): saves the diagram as standalone SVG (the page's colours written in, no + buttons).
  Give a maximum width and it is laid out again for that width, wrapping as on the page (drawn smaller if some piece
  cannot wrap that narrow). Give a page length and it is split into one file per page, between rows where a row fits
  on a page; a row taller than a page is cut where the page ends.
- **Verbose, with comments** (under the regex): the same regex in sections, as in the diagram, one line (or an
  indented block for a group or "one of", with `|` before each later option) per piece, each with a comment: the
  piece's own comment, or what it matches in words. A header says how to use it (Python's `re.VERBOSE`, or as a
  comment beside the one-line regex: JavaScript has no verbose flag). **Copy** it, or **Open** it full width.
  Decoding it gives back the same regex; the comments the page wrote itself are not read back as comments.
- **Comments**: each `# comment` of a verbose regex is drawn in green italics over the piece it is about: the
  outermost piece its line starts (`(?P<fill>.)?  # fill character` goes on the `fill` group, `(?:  # …` on the
  group that opens there). A comment on a line of its own goes on the next piece; one on a line that only closes a
  group (`)?  # end of …`) goes on that group, unless it has a comment already. Comments on `^` and `$` go over the
  start and end of the diagram. Text on different lines stays in separate pieces, so each keeps its comment. A
  piece's comment can be typed, changed or cleared in the **Comment** box of the Selected piece pane; comments are
  kept with the pattern but are not part of the regex.
  It is drawn as a diagram you can then change, with notes on what each unusual part means. Named groups
  `(?<name>…)` become a group "saved as name" (its name can be changed or cleared in the Selected piece pane);
  look-arounds `(?=…)` `(?!…)` `(?<=…)` `(?<!…)` become a dashed orange "check" group that matches no characters;
  `[^…]`, `\w`, `\d`, `\s` and ranges like `a-f` become Characters. `^` / `$` inside the regex and `\b` become Start / end
  pieces, `\1` / `\k<name>` Same text again, and lazy repeats stay lazy. What has no piece of its own (inline flags
  …) is kept as a grey Regex piece, written as it was. The pane says whether the diagram gives back
  the same regex, or how it writes it (`\d` as `[0-9]`, for example). An invalid regex is reported and the diagram
  left alone.
- **From values**: paste or drop real values (one per line, or a text file) and **Build from these values**. Each
  value is cut into runs of letters, runs of digits and the delimiters between them. Values with the same runs line up
  run by run whatever their delimiters, so a delimiter some values leave out becomes **optional** (not a second copy of
  the diagram), and the notes start with a summary such as *Delimiter "-": mandatory in 4 places; optional in 1 place*.
  A run that never changes becomes text, one with a few repeating values becomes "one of", and one that varies becomes
  characters of the kinds seen, keeping any character that is in the same place in every value and a shared start or
  end. Runs never split by a delimiter that repeat as a whole (`a10`, `t9r4`) stay one "one of". Values whose runs
  differ become options. Undo brings the old diagram back.
- **+ option** asks what the new option starts with (Text, One of, Characters, Any character, Group) or **Nothing**
  (a blank option, so the whole One of can be left out); closing the menu adds nothing.
- Every option of a One of has a red × at its end that removes the whole option (removing the last one removes the
  One of); when the option holds more than one piece it asks first, in the page (Keep / Remove; Escape keeps it). An empty ("nothing") option has one too.
- **Groups** treat several pieces as one, so they can be made optional or repeated together (e.g. `(?:-[0-9]{2})?`).
  Shift+click a second piece to select the run between them (on the same track), then **Group them**; or use
  **Put in a group** on one piece, or add an empty **Group** from a **+**. A group is drawn in a teal frame with its own
  **+** points; **Ungroup** puts its pieces back in line.

Tests: `tests/test_railroad.py` (pytest + Playwright, headless Chromium, the page opened from disk).
