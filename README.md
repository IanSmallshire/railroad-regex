# Regex Railroad

A single web page for reading and building regular expressions as railroad diagrams. Paste a complex regex to see
its structure, or give it a list of example values and it builds a starting regex from what they have in common. You
can then change the diagram piece by piece without writing regex by hand.

It was made for writing detection rules for AzureAnon. There, a rule describes known sensitive strings found in code,
and the regex is meant to find similar strings that were not listed. A capture name in a rule is the category the
match is added to.

The page has no dependencies, needs no build step and works offline.

## Running it

- **Download:** the latest release has the whole page as one file,
  [regex-railroad.html](https://github.com/IanSmallshire/regex-railroad/releases/latest/download/regex-railroad.html).
  Open it in a browser. The same file is in `dist/` in the repository.
- **From disk:** open `index.html` in a browser.
- **On the network:** run `./serve.sh [PORT] [BIND]`. The defaults are port 9081 on all interfaces. When the page is
  served over http(s), a **⬇ Download page** button saves `regex-railroad-vX.Y.Z.html`: one file with the styles and
  scripts inlined, which also works offline.

Your current pattern is kept in the browser's local storage.

## Three ways to start

| Start with | How | What you get |
| --- | --- | --- |
| Nothing | **New** | An empty track from *start* to *end*. |
| A regex | Paste it in the top box and press **Decode this regex** (Ctrl+Enter). | The regex drawn as a diagram, with notes on anything unusual. |
| Example values | Paste or drop values (one per line, or a text file) and press **Build from these values**. | A pattern that matches them, with a summary of what was found. |

**Examples…** offers some ready-made patterns. Undo (Ctrl+Z) brings back the diagram you had before.

### Decoding a regex

- Accepted input:
  - a plain regex, or `/…/flags` as it is written in code;
  - a verbose regex: several lines with `# comments`, or one with `(?x)` or the `x` flag. Spaces, line breaks and
    comments are dropped, except inside `[…]` or when escaped (`\ `, `\#`);
  - Python's `(?P<name>…)` and `(?P=name)`.
- What each part becomes:
  - named groups become groups "saved as *name*";
  - look-arounds become orange "check" groups;
  - `[^…]`, `\w`, `\d`, `\s` and ranges become **Characters**;
  - `^`, `$`, `\b` and `\B` become **Start / end** pieces;
  - `\1` and `\k<name>` become **Same text again**.
- Anything with no piece of its own (inline flags, for example) is kept as a grey **Regex** piece, written as it was.
- The notes say whether the diagram writes the regex back exactly, or how it differs (`\d` becomes `[0-9]`, for
  example).
- In a verbose regex, each `# comment` is drawn over the piece it describes:
  - a comment at the end of a line goes on the outermost piece that starts on that line;
  - a comment on a line of its own goes on the next piece;
  - a comment after a closing `)` goes on that group;
  - a block of comments at the top that is followed by a blank line is treated as a header, not as a piece's comment.

### Building from values

- Each value is cut into runs of letters, runs of digits and the delimiters between them.
- Values with the same runs are lined up run by run:
  - a delimiter that only some values have becomes optional;
  - a run that never changes becomes text;
  - a run with a few repeated values becomes **One of**;
  - a run that varies becomes **Characters** of the kinds seen.
- When the letters and digits fall differently (`hjgf`, `h65f`, `5dug`) but the values have the same number of parts
  between their delimiters (`this-is-hjgf-fd-7654`, `this-jg-dit8-fd-7543`), they are lined up by the delimiters
  instead: one path, where a part that mixes letters and digits becomes **Characters** of both (`[a-z0-9]{4}`).
- Values with a different number of parts become separate options.
- When every letter in the values is from a to f (GUIDs, hashes), they are taken as hex: a part with letters becomes
  `[0-9a-f]` rather than `[a-z0-9]`, so GUIDs give `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`.
- In the Selected piece pane, Characters have a **hex letters a–f** tick box under **digits 0–9**.
- **Special characters** (anything outside printable ASCII: a bullet `•`, a no-break space, `é`, an emoji, a tab) are
  written in the regex as their codes, `\u2022`, `\xa0`, `\t`, and an emoji as a pair `\ud83d\ude00`, so they can
  be seen and copied safely. Building from values and decoding a regex make each one a piece of its own, drawn with a
  dashed outline as the character and its code (`• U+2022`); one that cannot be seen is shown by name (`NBSP U+00A0`).
  Its **Character code** can be typed in the Selected piece pane. (Python's `re` reads `\u2022` and `\xa0` too, but
  not an emoji written as a pair.)
- The notes summarise the delimiters, e.g. *Delimiter "-": mandatory in 4 places; optional in 1 place*.

## Reading the diagram

The track runs left to right from **start** to **end**. A value matches if you can follow the track through it.

| Drawn as | Meaning |
| --- | --- |
| Blue rounded box | Text, matched exactly |
| Box: green, cyan, or sea green | Characters: green for letters, cyan for digits, sea green (between the two) for both |
| Dashed red box | Any character except those listed |
| Purple "one of" frame | Choose one of the options, each on its own track |
| Teal "group" frame | Pieces treated as one; "saved as *name*" when it captures |
| Dashed orange "check" frame | What must or must not come next or before; it matches no characters |
| Pink dotted box | Same text again as an earlier group, with a dotted line back to that group |
| Line over a piece | It is optional |
| Loop under a piece | It repeats; the label gives how many times, and "fewest" if the repeat is lazy |
| Green italics | A comment |

Each top-level piece has a **section colour**. The colour appears in a strip under the piece, as the underline of
its part of the regex, and behind the characters it matched in the examples. Hovering a section in the regex or in a
match highlights it in the diagram.

### Long diagrams

- A diagram too wide for the pane wraps into rows. The track runs down from the end of a row and back to the start of
  the next one.
- A group or option too wide for the pane wraps inside its frame:
  - after its last row the track carries straight on to whatever follows;
  - it climbs back up to the first row only where both ends must be level: inside a **One of**, or when the group is
    optional or repeats.
- To move around:
  - drag the background to pan;
  - use Ctrl+wheel or a pinch to zoom;
  - use the toolbar's **−**, **+**, **Fit width** and **100%** buttons;
  - use the **map** in the corner: click or drag it to jump to that part of the diagram.
- The divider between the columns can be dragged, or moved with the arrow keys. Double-click it to reset it.

## Editing

- **Adding pieces:** click a grey **+** on the track to add one of:
  - **Text**;
  - **One of…**;
  - **Characters**;
  - **Any character**;
  - **Check…**;
  - **Start / end**;
  - **Same text again…** (once there is a group). This asks which group to use. It lists every group in the order
    they are defined, by number and name, including groups that capture nothing yet; picking one of those makes it
    capture.
- **Changing a piece:** click it and use the **Selected piece** pane. There you can set:
  - its text or characters;
  - how many times it occurs: once, optional, exactly N, between N and M, at least N, or any number;
  - whether a repeat takes as few as possible;
  - its group name;
  - its **Comment**.
- The buttons that change pieces (split, convert, merge, group, move, delete) each show a small example of what they do.
  Group, merge and delete are in the bottom row of the pane, drawn as before ↓ after.
- **Right-click** a piece or a frame (or press the menu key on it) for a menu of what can be done with it: convert
  or split it, make it optional, repeat it or set it to once, group or ungroup it, add a comment, copy it as regex,
  or delete it. For a group, it offers naming it. For a one of, it also offers pulling out the common start/end, removing covered options and adding an option. Right-click inside a
  Shift+click run to group, merge or delete the whole run. Each item shows a small example of what it does, as
  before → after.
- **Name a group** with the **name** button at the top right of its frame (or **Name it** on its right-click menu):
  type a name and press Enter, and what the group matches is saved under it, `(?<name>…)`. The button then reads
  **rename**, and the popup can also remove the name.
- **How many times:** click the "4 times" under a repeated piece to pick it. Its numbers then get **−** and **+**
  buttons in the diagram (`1 to 3 times` has a pair for each end), so you can step the count without the pane.
  Quick clicks are one undo step.
- **Optional characters:** a Characters piece has an **Optional** tick box in the Selected piece pane, and
  **Make optional** on its right-click menu. `[a-z]{4}` becomes `(?:[a-z]{4})?`: none, or all four.
  Its right-click menu also sets how many characters: **Exactly …**, **Between … and …** or **At least …**; the piece
  is then picked, so you can step the numbers with − / + in the diagram.
- **Text pieces** can be:
  - split at the cursor;
  - split into parts, so `loc-01` becomes `loc`, `-`, `01`;
  - converted to characters with **Convert to characters**, giving the same kinds and length, so `Ab-12`
    becomes `[a-zA-Z0-9-]{5}`.
- **One of:** the **edit ▾** button at the top right of its frame opens a menu: convert to characters, add an
  option or "nothing", put it in a group, select it, or delete it. **Convert to characters** is also in the Selected
  piece pane. The characters are the kinds in its options, and the length runs from its shortest option to its
  longest, so `(?:6|65|7)` becomes `[0-9]{1,2}`.
- **Covered options:** each fixed-text option of a one of that another option already matches is marked with an
  orange **!** (hover it to see which). This is worked out again after every change. Click a mark to remove that
  option, or use **edit ▾ → Remove the covered options**. When only one option is left, its pieces go back in line.
  The Selected piece pane notes covered options too.
- **Pull out the common start/end:** when the options of a one of start or end with the same pieces,
  **edit ▾ → Pull out the common start/end** makes them one path: the shared start, a one of the parts that
  differ, then the shared end. What it matches stays the same. If only some options share the most, the menu also
  offers **Pull out from options 1 and 2** (for example), which leaves the others as they are. So
  `(?:this-[a-z]{2}-[a-z]{4}-fd-[0-9]{4}|this-[a-z]{2}-[a-z]{1,2}(?:6|65|7)[a-z]{1,2}-fd-[0-9]{4}|…)` becomes
  `(?:this-[a-z]{2}-(?:[a-z]{4}|[a-z]{1,2}(?:6|65|7)[a-z]{1,2})-fd-[0-9]{4}|…)`. Text is compared letter by
  letter, so `abc|abd` gives `ab(?:c|d)`. This is also on the right-click menu and in the Selected piece pane.
- **Merge into text:** Shift+click to select adjacent text pieces, then press **Merge into text** to make them one
  text piece (`loc`, `-`, `01` becomes `loc-01`). Each must occur a fixed number of times.
- **Merge into characters:** Shift+click to select adjacent pieces, then press **Merge into characters**. Their
  kinds are combined and their lengths added, so `[a-z]{2}[0-9]{2}` becomes `[a-z0-9]{4}`. This works for text,
  characters, and plain groups or one ofs made of those.
- **Groups:**
  - Shift+click a second piece to select the run between them, then press **Group them**;
  - or use **Put in a group** on a single piece;
  - **Ungroup** puts the pieces back in line.
- **Options:**
  - **+ option** on a One of adds a branch; **Nothing** adds an empty branch, which makes the whole choice optional;
  - the red × at the end of a branch removes it.
- **Keyboard:** Ctrl+Z / Ctrl+Y undo and redo, and Delete removes the selected piece.

## Output

The left column shows the pattern in several forms:

- **Regex:** the regex in one line, syntax coloured, with **Copy**. You can choose whole-value or anywhere matching,
  and an optional capture name for the whole match.
- **In words:** a plain-English sentence describing the pattern.
- **Verbose, with comments:** the same regex laid out in the diagram's sections.
  - Each piece gets a line, or an indented block for a group or **One of**.
  - Each line has a comment: your own, or a description of what the piece matches.
  - It works with Python's `re.VERBOSE`, or as documentation next to the one-line regex.
  - Decoding it gives back the same regex.
  - Use **Copy** to copy it, or **Open** to view it full width.
- **Examples it matches:** random values that match the pattern.
- **Try your own:** your own values, checked against the pattern.
- **Group columns:** when the pattern has groups, Examples and Try your own become a table.
  - There is one column per group, in the order the groups are defined.
  - Headings look like `\2 subnet`.
  - Groups that capture nothing get a column headed "group". A checkbox hides these columns.
  - "–" means the group took no part in the match.

### Export SVG

**Export SVG…** in the diagram toolbar saves the diagram as standalone SVG files, with the colours built in and the
+ buttons left out.

- **Maximum width:** the diagram is laid out again to fit this width. If a piece cannot wrap that narrow, the whole
  diagram is scaled down to fit.
- **Page length:** if set, you get one file per page.
  - Pages break between rows where a row fits on a page.
  - A row taller than a page is cut at the page boundary.
  - For A4 portrait, about 720 × 1050 px fits within the margins.

## Development

| File | Contents |
| --- | --- |
| `index.html` | The page |
| `style.css` | Styles |
| `model.js` | The pattern model with no DOM: parsing, regex and verbose output, sentences, building from values, examples |
| `diagram.js` | Diagram layout and drawing, editing, and the rest of the UI |
| `build.py`, `dist/regex-railroad.html` | The build, and the page built as one file |
| `tests/test_railroad.py` | pytest and Playwright tests, run in headless Chromium against the page opened from disk |

```sh
uv sync
uv run playwright install chromium
uv run pytest -q
```

`python3 build.py` writes `dist/regex-railroad.html` from the sources (the stylesheet and scripts inlined). Run it
after changing the page; a test fails when `dist/` is out of date.

To release: set the version in `model.js` and `pyproject.toml`, run `python3 build.py`, commit, then
`gh release create vX.Y.Z dist/regex-railroad.html`.

GitHub Actions runs the tests on every push and pull request.

The version is `RR.VERSION` in `model.js` and must match `pyproject.toml`; a test checks that they do.

## Licence

MIT. See [LICENSE](LICENSE).
