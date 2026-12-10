/* Regex Railroad: the model and everything computed from it (no DOM).

   A pattern is a sequence of pieces. Each piece:
     { id, type: "text" | "choice" | "group" | "chars" | "any" | "raw", min, max (null = no limit), ... }
       text:   { text }                                  exact characters
       choice: { options: [sequence, ...] }              one of several sequences (an empty one = may be left out)
       group:  { items: sequence, name?, look? }         several pieces treated as one, e.g. to repeat them together;
                                                         name: a named capture (?<name>…); look: a check that matches
                                                         no characters: "ahead" (?=…), "notAhead" (?!…),
                                                         "behind" (?<=…), "notBehind" (?<!…)
       chars:  { lower, upper, digits, extra, not? }     one character from these sets, e.g. [a-z0-9_-]; not: [^…]
       any:    {}                                        any single character
       raw:    { re }                                    regex kept as written (\b, back references …)
   The whole pattern: { items: sequence, whole: bool (match the whole value), name: "" (optional capture name) } */
(function (RR) {
  "use strict";

  RR.VERSION = "0.2.4"; // keep in step with pyproject.toml (a test checks)

  let nextId = 1;
  RR.newId = () => `n${nextId++}`;
  RR.syncIds = (pattern) => walk(pattern.items, (n) => { const k = +String(n.id).slice(1); if (k >= nextId) nextId = k + 1; });

  RR.make = function (type, fields) {
    if (type === "check") return RR.make("group", Object.assign({ look: "ahead" }, fields || {}));
    const base = { id: RR.newId(), type, min: 1, max: 1 };
    if (type === "edge") base.at = "start";
    if (type === "text") base.text = "";
    if (type === "choice") base.options = [[RR.make("text")], [RR.make("text")]];
    if (type === "group") base.items = [];
    if (type === "chars") Object.assign(base, { lower: true, upper: false, digits: false, extra: "" });
    return Object.assign(base, fields || {});
  };

  function walk(items, fn) {
    for (const n of items) {
      fn(n);
      if (n.type === "choice") n.options.forEach((o) => walk(o, fn));
      if (n.type === "group") walk(n.items, fn);
    }
  }
  RR.walk = walk;

  /** {node, list, index} for a piece id: the sequence holding it and where. */
  RR.find = function (items, id) {
    for (let i = 0; i < items.length; i++) {
      const n = items[i];
      if (n.id === id) return { node: n, list: items, index: i };
      if (n.type === "choice") for (const o of n.options) { const r = RR.find(o, id); if (r) return r; }
      if (n.type === "group") { const r = RR.find(n.items, id); if (r) return r; }
    }
    return null;
  };

  // --- regex ---------------------------------------------------------------------------------
  const CTRL = { "\t": "\\t", "\n": "\\n", "\r": "\\r", "\f": "\\f", "\v": "\\v" };
  /** A character outside printable ASCII (a bullet, a no-break space, é, an emoji, a control character): written
      in the regex as its code, so it can be seen and copied safely. */
  RR.isSpecial = (ch) => !/^[\x20-\x7e]$/.test(ch);
  /** How a special character is written: \t, \xe9, \u2022, or a surrogate pair \ud83d\ude00 (above U+FFFF). */
  RR.charEscape = function (ch) {
    if (CTRL[ch]) return CTRL[ch];
    const hex4 = (u) => u.toString(16).padStart(4, "0");
    const cp = ch.codePointAt(0);
    if (cp <= 0xff) return `\\x${cp.toString(16).padStart(2, "0")}`;
    if (cp <= 0xffff) return `\\u${hex4(cp)}`;
    return Array.from({ length: ch.length }, (_, k) => `\\u${hex4(ch.charCodeAt(k))}`).join("");
  };
  const special = (s, plain) => Array.from(s).map((c) => (RR.isSpecial(c) ? RR.charEscape(c) : plain(c))).join("");
  const escText = (s) => special(s, (c) => c.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
  const escClass = (s) => special(s, (c) => c.replace(/[\\\]^[-]/g, "\\$&"));
  /** A text piece that is one special character (drawn with its code: "• U+2022"). */
  RR.isCodePiece = (n) => n.type === "text" && Array.from(n.text || "").length === 1 && RR.isSpecial(n.text);
  const NAMES = { "\u00a0": ["NBSP", "no-break space"], "\u00ad": ["SHY", "soft hyphen"], "\u200b": ["ZWSP", "zero-width space"],
    "\u200c": ["ZWNJ", "zero-width non-joiner"], "\u200d": ["ZWJ", "zero-width joiner"], "\u2009": ["THSP", "thin space"],
    "\u202f": ["NNBSP", "narrow no-break space"], "\u2060": ["WJ", "word joiner"], "\ufeff": ["BOM", "byte order mark"],
    "\u3000": ["IDSP", "ideographic space"], "\u2002": ["ENSP", "en space"], "\u2003": ["EMSP", "em space"],
    "\t": ["TAB", "tab"], "\n": ["LF", "line feed"], "\r": ["CR", "carriage return"], "\f": ["FF", "form feed"], "\v": ["VT", "vertical tab"],
    "\u2022": [null, "bullet"], "\u2013": [null, "en dash"], "\u2014": [null, "em dash"], "\u2018": [null, "left single quote"],
    "\u2019": [null, "right single quote"], "\u201c": [null, "left double quote"], "\u201d": [null, "right double quote"],
    "\u2026": [null, "ellipsis"], "\u00a3": [null, "pound sign"], "\u20ac": [null, "euro sign"], "\u00b7": [null, "middle dot"] };
  /** { code: "U+2022", shown: "•" (or a short name for one that cannot be seen: "NBSP"), name: "bullet" or "" }. */
  RR.charInfo = function (ch) {
    const cp = ch.codePointAt(0);
    const [short, name] = NAMES[ch] || [null, ""];
    const unseen = /^[\p{C}\p{Z}]$/u.test(ch) && ch !== " ";
    return { code: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`, shown: short || (unseen ? "?" : ch), name };
  };
  /** Places that match no characters: the start or end of the text, a word boundary. */
  RR.EDGES = { start: ["^", "the start of the text", "start of text"], end: ["$", "the end of the text", "end of text"],
    word: ["\\b", "a word boundary", "word edge"], notWord: ["\\B", "not a word boundary", "not a word edge"] };
  /** Pieces that are never repeated: checks and edges. */
  RR.fixed = (n) => n.type === "edge" || (n.type === "group" && !!n.look);
  RR.LOOKS = { ahead: ["(?=", "followed by"], notAhead: ["(?!", "not followed by"], behind: ["(?<=", "just after"], notBehind: ["(?<!", "not just after"] };

  RR.quantifier = function (min, max) {
    if (min === 1 && max === 1) return "";
    if (min === 0 && max === 1) return "?";
    if (min === 0 && max === null) return "*";
    if (min === 1 && max === null) return "+";
    if (max === null) return `{${min},}`;
    if (min === max) return `{${min}}`;
    return `{${min},${max}}`;
  };

  const WHITE = " \t\n\r\f\v";

  /** "abcdefxyz-" -> ["a-f", "x", "y", "z", "-"]: runs of 3 or more letters or digits in a row as a range. */
  RR.spans = function (extra) {
    const chars = Array.from(new Set(Array.from(extra || "")));
    const out = [];
    for (let k = 0; k < chars.length;) {
      let j = k;
      const alnum = /[A-Za-z0-9]/.test(chars[k]);
      while (alnum && j + 1 < chars.length && chars[j + 1].charCodeAt(0) === chars[j].charCodeAt(0) + 1 && /[A-Za-z0-9]/.test(chars[j + 1])) j++;
      if (j - k >= 2) { out.push({ from: chars[k], to: chars[j] }); k = j + 1; }
      else { out.push({ ch: chars[k] }); k++; }
    }
    return out;
  };

  function charClass(n) {
    const parts = [];
    let extra = Array.from(new Set(Array.from(n.extra || ""))).join("");
    if (Array.from(WHITE).every((c) => extra.includes(c)) && (extra.length > WHITE.length || n.lower || n.upper || n.digits || n.not)) {
      parts.push("\\s"); extra = Array.from(extra).filter((c) => !WHITE.includes(c)).join("");
    }
    if (n.lower && n.upper && n.digits && extra.includes("_")) { parts.push("\\w"); extra = extra.replace("_", ""); }
    else {
      if (n.lower) parts.push("a-z");
      if (n.upper) parts.push("A-Z");
      if (n.digits) parts.push("0-9");
    }
    const hat = n.not ? "^" : "";
    if (!parts.length && extra === WHITE && !n.not) return "\\s";
    if (!parts.length && extra.length === 1 && !n.not) return escText(extra).replace(/[\t\n\r\f\v]/g, (c) => CTRL[c]); // one character needs no class
    if (!parts.length && !extra) return n.not ? "[^]" : "(?!)"; // anything / nothing
    // a "-" last needs no escape: [\w.@-]
    const dash = extra.includes("-") ? "-" : "";
    const rest = RR.spans(extra.replace("-", "")).map((x) => (x.ch ? escClass(x.ch) : `${x.from}-${x.to}`)).join("");
    return `[${hat}${parts.join("")}${rest}${dash}]`;
  }

  // One character, an escaped character, a class or a group: a quantifier can follow it directly.
  const ATOMIC = /^(?:\\x[0-9a-f]{2}|\\u[0-9a-f]{4}|\\.|[^\\[\](){}|?*+^$]|\[(?:\\.|[^\]\\])*\]|\((?:\?:)?[^()]*\))$/;

  // Capture groups are numbered in the order they open; a "same text again" piece points at one by id. While the regex
  // is written, `numbers` holds the numbers (id -> n); in `named` mode (for colouring) every capture gets a name.
  let numbers = new Map(), named = false, targets = null;
  /** The group a "same text again" piece points at (in the pattern last written out), or null if it has gone. */
  function refTarget(n) {
    if (!targets) return null;
    if (targets.name && n.to === "pattern") return { id: "pattern", name: targets.name };
    const at = RR.find(targets.items, n.to);
    return at && at.node.type === "group" && !at.node.look && (at.node.name || at.node.capture) ? at.node : null;
  }
  RR.refTarget = (pattern, n) => { const keep = targets; targets = pattern; const t = refTarget(n); targets = keep; return t; };
  RR.captures = function (pattern) {
    const out = [];
    walk(pattern.items, (n) => { if (n.type === "group" && !n.look && (n.name || n.capture)) out.push(n); });
    return out;
  };
  function number(pattern) {
    numbers = new Map();
    RR.captures(pattern).forEach((n, i) => numbers.set(n.id, i + 1 + (pattern.name ? 1 : 0)));
    return numbers;
  }
  RR.numbers = (pattern) => new Map(number(pattern));
  const SECTION_NAME = (id) => `rr_c${id}`;
  const SPY_NAME = (id) => `rr_g${id}`;
  let spy = false, lookDepth = 0; // RR.spyRegex: every group not in a check is captured too

  /** {re, atomic}: atomic means a quantifier can follow it directly. */
  function core(n) {
    if (n.type === "text") {
      const re = escText(n.text || "");
      return { re, atomic: ATOMIC.test(re) };
    }
    if (n.type === "chars") return { re: charClass(n), atomic: true };
    if (n.type === "any") return { re: ".", atomic: true };
    if (n.type === "raw") return { re: n.re || "", atomic: ATOMIC.test(n.re || "") };
    if (n.type === "edge") return { re: (RR.EDGES[n.at] || RR.EDGES.start)[0], atomic: true };
    if (n.type === "ref") {
      const target = refTarget(n);
      if (!target) return { re: "", atomic: true };
      if (target.name) return { re: `\\k<${target.name}>`, atomic: true };
      if (named) return { re: `\\k<${SECTION_NAME(target.id)}>`, atomic: true };
      return { re: `\\${numbers.get(target.id) || 1}`, atomic: true };
    }
    if (n.type === "group") {
      if (n.look) lookDepth++;
      let re;
      try { re = RR.toRegexBody(n.items); } finally { if (n.look) lookDepth--; }
      if (n.look && RR.LOOKS[n.look]) return { re: `${RR.LOOKS[n.look][0]}${re})`, atomic: true };
      if (n.name) return { re: `(?<${n.name}>${re})`, atomic: true };
      if (n.capture) return { re: named ? `(?<${SECTION_NAME(n.id)}>${re})` : `(${re})`, atomic: true };
      return { re, atomic: ATOMIC.test(re) };
    }
    const alts = n.options.map(RR.toRegexBody);
    const filled = alts.filter((a) => a !== "");
    if (!filled.length) return { re: "", atomic: true };
    if (filled.length === 1) return { re: filled[0], atomic: ATOMIC.test(filled[0]) };
    return { re: `(?:${filled.join("|")})`, atomic: true };
  }

  /** The repeat a piece really has: a choice with an empty option can be left out. */
  RR.effectiveRepeat = function (n) {
    const leftOut = n.type === "choice" && n.options.some((o) => RR.toRegexBody(o) === "");
    return { min: leftOut ? 0 : n.min, max: n.max };
  };

  RR.nodeRegex = function (n) {
    const c = core(n);
    if (c.re === "") return "";
    if (RR.fixed(n)) return c.re; // a check or an edge is not repeated
    const { min, max } = RR.effectiveRepeat(n);
    const q = RR.quantifier(min, max);
    const re = !q ? c.re : (c.atomic ? c.re : `(?:${c.re})`) + q + (n.lazy && min !== max ? "?" : "");
    // spying: a group that captures nothing gets a name, around all it matches (its repeats too)
    if (spy && !lookDepth && n.type === "group" && !n.look && !n.name && !n.capture) return `(?<${SPY_NAME(n.id)}>${re})`;
    return re;
  };

  // \1 then a digit would read as \10: keep them apart
  RR.toRegexBody = (items) => items.map(RR.nodeRegex).reduce((out, f) => out + (/\\[1-9]\d*$/.test(out) && /^\d/.test(f) ? "(?:)" : "") + f, "");

  RR.toRegex = function (pattern) {
    number(pattern);
    targets = pattern;
    let body = RR.toRegexBody(pattern.items);
    if (pattern.name) body = `(?<${pattern.name}>${body})`;
    return pattern.whole ? `^${body}$` : body;
  };

  /** The groups a "same text again" can point at, in the order they are defined (the order of their opening
      brackets): [{ group, n, captured }], n: its number in the regex if it captures (a group that does not would be
      captured when picked). Checks themselves are not in the list. */
  RR.groupsInOrder = function (pattern) {
    const nums = number(pattern), out = [];
    walk(pattern.items, (g) => {
      if (g.type === "group" && !g.look) out.push({ group: g, n: nums.get(g.id) || null, captured: !!(g.name || g.capture) });
    });
    return out;
  };

  /** For the examples table: one regex in which every group outside a check captures, and its columns in order:
      [{ key, id, n, name, captured, whole }]: `key` is the group's name in the regex's match.groups; `n` the number
      a captured group has in the real regex (what \N refers to). null if it cannot be built (a raw \1, a repeated name). */
  RR.spyRegex = function (pattern) {
    const nums = number(pattern);
    targets = pattern; named = true; spy = true; lookDepth = 0;
    let body;
    try { body = RR.toRegexBody(pattern.items); } finally { named = false; spy = false; lookDepth = 0; }
    if (/(^|[^\\])(\\\\)*\\[1-9]/.test(body)) return null;
    if (pattern.name) body = `(?<${pattern.name}>${body})`;
    let re;
    try { re = new RegExp(pattern.whole ? `^${body}$` : body, "u"); } catch (_) { return null; }
    const cols = [];
    if (pattern.name) cols.push({ key: pattern.name, id: "pattern", n: 1, name: pattern.name, captured: true, whole: true });
    (function visit(items, inLook) {
      for (const n of items) {
        if (n.type === "group") {
          if (!n.look && (n.name || n.capture)) cols.push({ key: n.name || SECTION_NAME(n.id), id: n.id, n: nums.get(n.id), name: n.name || "", captured: true });
          // optional (or "any number"): an empty capture means it was left out
          else if (!n.look && !inLook && RR.nodeRegex(n)) cols.push({ key: SPY_NAME(n.id), id: n.id, n: null, name: "", captured: false, optional: n.min === 0 });
          visit(n.items, inLook || !!n.look);
        } else if (n.type === "choice") n.options.forEach((o) => visit(o, inLook));
      }
    })(pattern.items, false);
    return { re, cols };
  };

  // --- the verbose form: one section per piece, each with a comment ---------------------------------
  const ONE_LINE = 28; // a group or choice this short (with no comments inside) stays on one line

  /** A regex fragment made safe for the verbose (x) form: outside [ … ], a space or # is escaped and other white
      space is written as an escape, since in that form they would be layout. */
  function xSafe(re) {
    let out = "", inClass = false;
    const ws = { "\t": "\\t", "\n": "\\n", "\r": "\\r", "\f": "\\f", "\v": "\\v" };
    for (let i = 0; i < re.length; i++) {
      const c = re[i];
      if (c === "\\") { out += c + (re[i + 1] || ""); i++; continue; }
      if (inClass) { out += ws[c] || c; if (c === "]") inClass = false; continue; }
      if (c === "[") { out += c; inClass = true; if (re[i + 1] === "^") out += re[++i]; if (re[i + 1] === "]") out += re[++i]; continue; }
      out += c === " " ? "\\ " : c === "#" ? "\\#" : ws[c] || c;
    }
    return out;
  }

  /** Lines [{ code, note, depth }] for a sequence, `depth` levels in. */
  function verboseLines(items, depth) {
    const out = [];
    for (const n of items) out.push(...verboseNode(n, depth));
    return out;
  }

  const hasNote = (n) => { let f = false; walk([n], (m) => { if (m.note) f = true; }); return f; };
  const oneLine = (s) => String(s).replace(/\s*\n\s*/g, "; ");

  /** How often a group or choice repeats, in words: "can be left out", "once or more", "2 to 5 times" … */
  function repeatWords(n) {
    const { min, max } = RR.effectiveRepeat(n);
    const w = min === 0 && max === 1 ? "can be left out" : max === null ? (min === 0 ? "any number of times" : min === 1 ? "once or more" : `${min} or more times`)
      : min === max ? `${min} times` : `${min} to ${max} times`;
    return w + (n.lazy && min !== max ? ", as few as possible" : "");
  }

  function verboseNode(n, depth) {
    const whole = RR.nodeRegex(n);
    if (!whole) return [];
    const note = n.note ? oneLine(n.note) : RR.describeNode(n);
    const nested = n.type === "group" || n.type === "choice";
    // short and nothing commented inside: one line
    if (!nested || (whole.length <= ONE_LINE && !n.items?.some(hasNote) && !(n.options || []).some((o) => o.some(hasNote))))
      return [{ code: xSafe(whole), note, depth }];
    const { min, max } = RR.effectiveRepeat(n);
    const q = RR.fixed(n) || !RR.quantifier(min, max) ? "" : RR.quantifier(min, max) + (n.lazy && min !== max ? "?" : "");
    if (n.type === "group") {
      const open = n.look ? RR.LOOKS[n.look][0] : n.name ? `(?<${n.name}>` : n.capture ? "(" : "(?:";
      const what = n.look ? `check: ${RR.LOOKS[n.look][1]} … (matches no characters)` : n.name ? `saved as "${n.name}":` :
        n.capture ? `group ${numbers.get(n.id) || "?"}:` : "a group:";
      return [{ code: open, note: n.note ? oneLine(n.note) : what, depth }, ...verboseLines(n.items, depth + 1),
        { code: `)${q}`, note: q ? `(the group above) ${repeatWords(n)}` : "", depth }];
    }
    // a choice: (?: then each option, the later ones after a |
    const filled = n.options.filter((o) => RR.toRegexBody(o) !== "");
    const lines = [{ code: "(?:", note: n.note ? oneLine(n.note) : filled.length > 1 ? "one of:" : "optionally:", depth }];
    filled.forEach((o, k) => {
      const ls = verboseLines(o, depth + 1);
      if (k && ls.length) ls[0] = Object.assign({}, ls[0], { bar: true });
      lines.push(...ls);
    });
    lines.push({ code: `)${q}`, note: q ? `(the choice above) ${repeatWords(n)}` : "", depth });
    return lines;
  }

  /** The comments the verbose form writes by itself for a piece: read back, they are not kept as its comment. */
  function autoNotes(n) {
    const out = [RR.describeNode(n)];
    if (n.type === "group") {
      out.push("a group:", `group ${numbers.get(n.id) || "?"}:`, `(the group above) ${repeatWords(n)}`);
      if (n.name) out.push(`saved as "${n.name}":`);
      if (n.look) out.push(`check: ${RR.LOOKS[n.look][1]} … (matches no characters)`);
    }
    if (n.type === "choice") out.push("one of:", "optionally:", `(the choice above) ${repeatWords(n)}`);
    return out;
  }

  function dropAutoNotes(pattern) {
    number(pattern);
    targets = pattern;
    walk(pattern.items, (n) => { if (n.note && autoNotes(n).includes(n.note)) delete n.note; });
    if (pattern.startNote === "the start of the value" || /^all of the match is saved as ".*":$/.test(pattern.startNote || "")) delete pattern.startNote;
    if (pattern.endNote === "the end of the value") delete pattern.endNote;
  }

  /** The regex in the verbose form, for Python's re.VERBOSE (or (?x)), or to keep as a comment: a header in words,
      then one line (or a block) per piece of the diagram, each with its comment or what it matches. */
  RR.toVerbose = function (pattern) {
    number(pattern);
    targets = pattern;
    const lines = [];
    if (pattern.whole) lines.push({ code: "^", note: pattern.startNote ? oneLine(pattern.startNote) : "the start of the value", depth: 0 });
    const d = pattern.name ? 1 : 0;
    if (pattern.name) lines.push({ code: `(?<${pattern.name}>`, note: `all of the match is saved as "${pattern.name}":`, depth: 0 });
    lines.push(...verboseLines(pattern.items, d));
    if (pattern.name) lines.push({ code: ")", note: "", depth: 0 });
    if (pattern.whole) lines.push({ code: "$", note: pattern.endNote ? oneLine(pattern.endNote) : "the end of the value", depth: 0 });
    // the code at two spaces a level, "| " before a later option; comments lined up after the code
    const codeOf = (l) => (l.bar ? "  ".repeat(l.depth - 1) + "| " : "  ".repeat(l.depth)) + l.code;
    const codes = lines.map(codeOf);
    const col = Math.min(40, Math.max(...codes.map((c) => c.length))) + 2;
    const wrap = (text) => {
      const out = [];
      let cur = "#";
      for (const w of text.split(/\s+/).filter(Boolean)) {
        if (cur.length + 1 + w.length > 78 && cur !== "#") { out.push(cur); cur = "#"; }
        cur += ` ${w}`;
      }
      return out.concat(cur);
    };
    const sentence = RR.sentence(pattern);
    const head = [
      ...(sentence.length <= 320 ? [...wrap(sentence), "#"] : []), // a long one would only repeat the comments below
      ...wrap("Verbose form: spaces, line breaks and # comments are layout. Use it with Python's re.VERBOSE (or (?x) " +
        "at the start; in Python write (?P<name>…) and (?P=name)), or keep it as a comment beside the one-line regex: " +
        "JavaScript has no verbose flag."),
    ];
    if (!pattern.whole && pattern.startNote) head.unshift(...wrap(oneLine(pattern.startNote)), "#");
    const body = lines.map((l, i) => (l.note ? codes[i].padEnd(col) + `# ${l.note}` : codes[i]).replace(/\s+$/, ""));
    return [...head, "", ...body].join("\n") + "\n";
  };

  RR.validName = (name) => !name || /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);

  // --- plain English ---------------------------------------------------------------------------
  const quote = (s) => `"${s}"`;

  function setNames(n) {
    const names = [];
    if (n.lower) names.push("lowercase letters");
    if (n.upper) names.push("uppercase letters");
    if (n.digits) names.push("digits");
    const extra = Array.from(new Set(Array.from(n.extra || "")));
    const shown = (c) => ({ " ": "space", "\t": "tab", "\n": "new line", "\r": "return", "\f": "form feed", "\v": "vertical tab" })[c];
    const named = extra.filter(shown), plain = extra.filter((c) => !shown(c));
    if (named.length >= 4) names.push("white space"); else names.push(...named.map(shown));
    const spans = RR.spans(plain.join(""));
    names.push(...spans.filter((x) => !x.ch).map((x) => `${x.from} to ${x.to}`));
    const single = spans.filter((x) => x.ch).map((x) => x.ch);
    if (single.length) names.push(single.length === 1 ? quote(single[0]) : `any of ${quote(single.join(""))}`);
    return names;
  }

  RR.countPhrase = function (min, max) {
    if (min === 1 && max === 1) return "";
    if (min === 0 && max === 1) return "optionally";
    if (max === null) return min === 0 ? "any number of" : `at least ${min}`;
    if (min === max) return `${min}`;
    return `${min} to ${max}`;
  };

  RR.describeNode = function (n) {
    const { min, max } = RR.effectiveRepeat(n);
    const count = RR.countPhrase(min, max);
    let what;
    if (n.type === "edge") return `(${(RR.EDGES[n.at] || RR.EDGES.start)[1]})`;
    if (n.type === "group" && n.look) {
      const inner = RR.describe(n.items);
      return `(${RR.LOOKS[n.look][1]} ${n.items.length > 1 ? `(${inner})` : inner || "nothing"}, which is checked but not part of the match)`;
    }
    if (n.type === "text") what = !n.text ? "(nothing yet)" : RR.isCodePiece(n)
      ? `the character ${RR.charInfo(n.text).shown} (${RR.charInfo(n.text).code}${RR.charInfo(n.text).name ? `, ${RR.charInfo(n.text).name}` : ""})` : quote(n.text);
    else if (n.type === "raw") what = RR.rawMeaning(n.re);
    else if (n.type === "ref") what = `the same text as ${RR.groupName(refTarget(n))} matched`;
    else if (n.type === "any") what = min === 1 && max === 1 ? "any character" : "characters of any kind";
    else if (n.type === "chars") {
      const names = setNames(n);
      const single = min === 1 && max === 1;
      what = n.not
        ? `${single ? "any character" : "characters"} except ${names.length ? names.join(" or ") : "nothing"}`
        : names.length ? (single ? "one of " : "") + names.join(" or ") : "(no characters chosen)";
    } else if (n.type === "group") {
      const inner = RR.describe(n.items);
      what = !n.items.length ? "(an empty group)" : n.items.length === 1 && !n.name ? inner : `(${inner})`;
      if (n.name) what += ` saved as "${n.name}"`;
      else if (n.capture) what += ` captured as group ${numbers.get(n.id) || "?"}`;
    } else {
      const alts = n.options.map((o) => RR.describe(o)).filter((d) => d);
      what = alts.length ? `one of ${alts.join(" or ")}` : "(no options yet)";
    }
    if (!count) return what;
    const lazy = n.lazy && min !== max ? " (as few as possible)" : "";
    if (count === "optionally") return `optionally ${what}${lazy}`;
    if (n.type === "text" || n.type === "choice" || n.type === "group" || n.type === "ref") return `${what} ${count === "any number of" ? "any number of times" : count + " times"}${lazy}`;
    return `${count} ${what}${lazy}`;
  };

  /** How a capture is called in words: "group 1" or "subnet"; "a group that has been removed" when it has gone. */
  RR.groupName = (g) => (!g ? "a group that has been removed" : g.name ? `"${g.name}"` : `group ${numbers.get(g.id) || "?"}`);

  /** "\"loc\", then \"-\", then one of \"abc\" or \"def\"" */
  RR.describe = (items) => items.map(RR.describeNode).join(", then ");

  RR.sentence = function (pattern) {
    if (!pattern.items.length) return "Nothing yet: click + to add the first piece.";
    number(pattern); targets = pattern;
    const body = RR.describe(pattern.items);
    return pattern.whole ? `The whole value is ${body}.` : `Finds ${body}, anywhere in the text.`;
  };

  /** Plain words for a piece kept as written. */
  RR.rawMeaning = function (re) {
    const known = { "\\b": "a word boundary (no character)", "\\B": "not a word boundary (no character)", "^": "the start of the text", "$": "the end of the text" };
    if (known[re]) return known[re];
    if (/^\\[1-9][0-9]*$/.test(re)) return `the same text as group ${re.slice(1)} matched`;
    if (/^\\k<.+>$/.test(re)) return `the same text as "${re.slice(3, -1)}" matched`;
    return `the regex ${re}`;
  };

  // --- random examples -------------------------------------------------------------------------
  const ANY_POOL = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.";
  const OPEN_END = 3; // "at least N" examples use up to N + 3

  function pool(n) {
    let s = "";
    if (n.lower) s += "abcdefghijklmnopqrstuvwxyz";
    if (n.upper) s += "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    if (n.digits) s += "0123456789";
    return s + (n.extra || "");
  }

  let caught = new Map(); // what each capture last matched, for "same text again"
  function genItems(items, rand) {
    return items.map((n) => genNode(n, rand)).join("");
  }

  function genNode(n, rand) {
    const { min, max } = RR.effectiveRepeat(n);
    const hi = max === null ? min + OPEN_END : max;
    const times = min + Math.floor(rand() * (hi - min + 1));
    let out = "";
    for (let i = 0; i < times; i++) {
      if (n.type === "text") out += n.text || "";
      else if (n.type === "any") out += ANY_POOL[Math.floor(rand() * ANY_POOL.length)];
      else if (n.type === "chars") {
        const p = n.not ? Array.from(ANY_POOL).filter((c) => !pool(n).includes(c)).join("") : pool(n);
        if (p) out += p[Math.floor(rand() * p.length)];
      } else if (n.type === "raw" || n.type === "edge") break;  // no characters (or no example) for it
      else if (n.type === "ref") out += caught.get(n.to) || "";
      else if (n.type === "group") {
        if (n.look) break;                                      // a check adds no characters
        const text = genItems(n.items, rand);
        if (n.name || n.capture) caught.set(n.id, text);
        out += text;
      }
      else {
        const filled = n.options.filter((o) => RR.toRegexBody(o) !== "");
        if (filled.length) out += genItems(filled[Math.floor(rand() * filled.length)], rand);
      }
    }
    return out;
  }

  /** Up to `count` different values the pattern matches. `rand` defaults to Math.random. */
  RR.examples = function (pattern, count, rand) {
    const r = rand || Math.random;
    const seen = new Set();
    for (let tries = 0; tries < count * 20 && seen.size < count; tries++) { caught = new Map(); seen.add(genItems(pattern.items, r)); }
    return Array.from(seen);
  };

  /** A seeded random source, for repeatable examples in tests. */
  RR.seeded = function (seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1e9) / 1e9; };
  };

  // --- a first diagram from examples ---------------------------------------------------------------
  // Each value is cut into runs of letters, runs of digits and the delimiters between them (anything else).
  // Values with the same runs (by kind) line up run by run, whatever their delimiters: so a delimiter that some values
  // leave out becomes an optional piece instead of a second copy of the whole pattern. A run is fixed text when every
  // value agrees, one of a few options when values repeat, and otherwise characters of the kinds seen (keeping any
  // character that is in the same place in every value, and a shared start or end). Values whose runs differ become
  // options of a choice.

  const MAX_OPTIONS = 6;

  const kindOf = (run) => (/[0-9]/.test(run[0]) ? "9" : "a");

  /** "web-a10npd" -> { runs: ["web", "a", "10", "npd"], gaps: ["", "-", "", "", ""] }: gaps[i] comes before runs[i]. */
  function cut(v) {
    const runs = [], gaps = [""];
    for (const t of v.match(/[A-Za-z]+|[0-9]+|[^A-Za-z0-9]+/g) || []) {
      if (/[A-Za-z0-9]/.test(t[0])) { runs.push(t); gaps.push(""); } else gaps[gaps.length - 1] += t;
    }
    return { runs, gaps };
  }

  /** Like cut, but letters and digits together are one run: only the delimiters split ("h65f-fd" -> h65f, fd). */
  function cutByDelimiters(v) {
    const runs = [], gaps = [""];
    for (const t of v.match(/[A-Za-z0-9]+|[^A-Za-z0-9]+/g) || []) {
      if (/[A-Za-z0-9]/.test(t[0])) { runs.push(t); gaps.push(""); } else gaps[gaps.length - 1] += t;
    }
    return { runs, gaps };
  }

  // while building from values: true when every letter in all of them is from a to f (or A to F), 8 or more of them,
  // with digits too: the values are hex (GUIDs, hashes), so a part with letters is 0–9 a–f, not all letters
  let hexValues = false;
  const HEX_ONLY = /^(?:[a-f]+|[A-F]+)$/;

  /** Characters of the kinds in `values`, as long as the shortest to the longest. `hex`: building from values, so a
      part with letters becomes hex when the values are (see hexValues). */
  function charsFor(values, hex) {
    const all = values.join("");
    const lengths = values.map((v) => v.length);
    const n = { lower: /[a-z]/.test(all), upper: /[A-Z]/.test(all), digits: /[0-9]/.test(all),
      extra: Array.from(new Set(all.replace(/[A-Za-z0-9]/g, ""))).join("") };
    const letters = all.replace(/[^A-Za-z]/g, "");
    if (hex && hexValues && letters && HEX_ONLY.test(letters)) {
      n.extra += n.lower ? "abcdef" : "ABCDEF";
      n.lower = n.upper = false;
    }
    if (!n.lower && !n.upper && !n.digits && !n.extra) n.lower = true;
    return RR.make("chars", Object.assign(n, { min: Math.min(...lengths), max: Math.max(...lengths) }));
  }

  /** A text piece as Characters of the same kinds, as many as it has letters: "ab-1" -> 4 of a–z, 0–9 or -. */
  RR.textToChars = function (n) {
    const len = n.text.length;
    const c = charsFor([n.text]);
    Object.assign(c, { min: len * n.min, max: n.max === null ? null : len * n.max });
    if (n.lazy && c.min !== c.max) c.lazy = true;
    return c;
  };

  /** What a run of pieces could be as one Characters piece: { set: {lower, upper, digits, extra}, min, max } (max null:
      no limit), or null when a piece cannot be (a check, a capture, "not" characters, any character …). Text counts
      its letters; a "one of" takes the fewest and most of its options; repeats multiply. */
  RR.charsSpan = function (nodes) {
    const set = { lower: false, upper: false, digits: false, extra: "" };
    const add = (o) => { set.lower ||= o.lower; set.upper ||= o.upper; set.digits ||= o.digits;
      for (const c of o.extra || "") if (!set.extra.includes(c)) set.extra += c; };
    const times = (a, n) => ({ min: a.min * n.min, max: a.max === null || n.max === null ? null : a.max * n.max });
    function seq(items) {
      let min = 0, max = 0;
      for (const n of items) {
        const r = one(n);
        if (!r) return null;
        min += r.min; max = max === null || r.max === null ? null : max + r.max;
      }
      return { min, max };
    }
    function one(n) {
      if (n.type === "text") {
        add({ lower: /[a-z]/.test(n.text), upper: /[A-Z]/.test(n.text), digits: /[0-9]/.test(n.text), extra: n.text.replace(/[A-Za-z0-9]/g, "") });
        return times({ min: n.text.length, max: n.text.length }, n);
      }
      if (n.type === "chars") { if (n.not) return null; add(n); return { min: n.min, max: n.max }; }
      if (n.type === "group") { if (n.look || n.name || n.capture) return null; const r = seq(n.items); return r && times(r, n); }
      if (n.type === "choice") {
        const rs = n.options.map(seq);
        if (!rs.length || rs.some((r) => !r)) return null;
        return times({ min: Math.min(...rs.map((r) => r.min)), max: rs.some((r) => r.max === null) ? null : Math.max(...rs.map((r) => r.max)) }, n);
      }
      return null;
    }
    const r = seq(nodes);
    if (!r || (!set.lower && !set.upper && !set.digits && !set.extra) || r.max === 0) return null;
    return { set, min: r.min, max: r.max };
  };

  /** The text an option always matches, if it is only text (repeated a fixed number of times); else null. */
  function staticText(option) {
    if (!option.length || !option.every((n) => n.type === "text" && n.min === n.max && n.max !== null)) return null;
    return option.map((n) => n.text.repeat(n.min)).join("");
  }

  /** Options of a one of that only ever match a fixed text which another option matches too, so they add nothing:
      [{ index, text, by: [indexes of the options that match it] }]. Of two options with the same text, the later is
      the one covered; removing every option listed leaves what the one of matches unchanged. */
  RR.coveredOptions = function (choice) {
    const res = choice.options.map((o, j) => {
      if (!o.length) return null;
      try { return new RegExp(`^(?:${RR.toRegexBody(o)})$`); } catch (_) { return null; }
    });
    const texts = choice.options.map(staticText);
    const out = [];
    texts.forEach((t, i) => {
      if (t === null) return;
      const by = [];
      choice.options.forEach((o, j) => {
        if (j === i || !res[j]) return;
        if (texts[j] === t && j > i) return; // the same text again: the earlier one stays
        if (res[j].test(t)) by.push(j);
      });
      if (by.length) out.push({ index: i, text: t, by });
    });
    return out;
  };

  /** Plain text pieces cut so each special character (see isSpecial) is a piece of its own, all the way in: "• ab" ->
      "•", " ab". `seen` (a Set) collects the special characters found. */
  RR.splitSpecial = function (items, seen) {
    const out = [];
    for (const n of items) {
      if (n.type === "group") n.items = RR.splitSpecial(n.items, seen);
      if (n.type === "choice") n.options = n.options.map((o) => RR.splitSpecial(o, seen));
      const chars = n.type === "text" ? Array.from(n.text) : [];
      if (!chars.some(RR.isSpecial)) { out.push(n); continue; }
      chars.filter(RR.isSpecial).forEach((c) => seen && seen.add(c));
      if (n.min !== 1 || n.max !== 1 || n.lazy || chars.length === 1) { out.push(n); continue; } // a repeat keeps its text whole
      let run = "";
      const parts = [];
      for (const c of chars) {
        if (RR.isSpecial(c)) { if (run) parts.push(run); parts.push(c); run = ""; } else run += c;
      }
      if (run) parts.push(run);
      parts.forEach((t, k) => { const m = RR.make("text", { text: t }); if (k === 0 && n.note) m.note = n.note; out.push(m); });
    }
    return out;
  };

  /** An option as pieces to compare one by one: plain text split into its characters ("ab" -> "a", "b"). */
  function units(option) {
    const out = [];
    for (const n of option) {
      if (n.type === "text" && n.min === 1 && n.max === 1 && !n.lazy && n.text.length > 1) {
        Array.from(n.text).forEach((ch, k) => out.push(RR.make("text", k === 0 && n.note ? { text: ch, note: n.note } : { text: ch })));
      } else out.push(n);
    }
    return out;
  }

  /** Neighbouring plain text pieces back into one (new pieces: the ones given are left as they are), comments joined. */
  function joinText(nodes) {
    const out = [];
    const plain = (x) => x && x.type === "text" && x.min === 1 && x.max === 1 && !x.lazy;
    for (const n of nodes) {
      const last = out[out.length - 1];
      if (plain(n) && plain(last)) {
        const t = RR.make("text", { text: last.text + n.text });
        const notes = [last.note, n.note].filter(Boolean);
        if (notes.length) t.note = notes.join("; ");
        out[out.length - 1] = t;
      } else out.push(n);
    }
    return out;
  }

  /** How many pieces (text counted by its characters) the options all start with (a) and all end with (b). */
  function shared(options) {
    const us = options.map(units);
    const keys = us.map((o) => o.map((n) => RR.toRegexBody([n])));
    const shortest = Math.min(...us.map((o) => o.length));
    let a = 0;
    while (a < shortest && keys.every((k) => k[a] === keys[0][a])) a++;
    let b = 0;
    while (b < shortest - a && keys.every((k) => k[k.length - 1 - b] === keys[0][keys[0].length - 1 - b])) b++;
    return { a, b, us };
  }

  /** Options of a one of (all, or those at `indexes`) that start and/or end with the same pieces, made one option:
      the shared start, a one of the parts that differ, the shared end. { options (the one of's new options), start,
      end, indexes } or null when they share nothing. What the one of matches stays the same. */
  RR.pullOutCommon = function (choice, indexes) {
    const idx = Array.from(new Set(indexes || choice.options.map((_, i) => i))).sort((x, y) => x - y);
    if (idx.length < 2) return null;
    const { a, b, us } = shared(idx.map((i) => choice.options[i]));
    if (!a && !b) return null;
    const first = us[0];
    const start = joinText(first.slice(0, a)), end = joinText(first.slice(first.length - b));
    const middles = [], seen = new Set();
    for (const o of us) {
      const m = joinText(o.slice(a, o.length - b));
      const k = RR.toRegexBody(m);
      if (!seen.has(k)) { seen.add(k); middles.push(m); }
    }
    const inner = middles.length === 1 ? middles[0] : [RR.make("choice", { options: middles })];
    const options = [];
    choice.options.forEach((o, i) => {
      if (i === idx[0]) options.push([...start, ...inner, ...end]);
      else if (!idx.includes(i)) options.push(o);
    });
    return { options, start, end, indexes: idx };
  };

  /** The options that share the most at their start and end (counting text by its characters): indexes, or null
      when no two options share anything. Grown from the best pair while what they share stays as long. */
  RR.bestPullOut = function (choice) {
    const n = choice.options.length;
    const size = (ix) => { const s = shared(ix.map((i) => choice.options[i])); return s.a + s.b; };
    let best = null, most = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const k = size([i, j]);
      if (k > most) { most = k; best = [i, j]; }
    }
    if (!best) return null;
    for (let i = 0; i < n; i++) if (!best.includes(i) && size([...best, i]) === most) best.push(i);
    return best.sort((x, y) => x - y);
  };

  /** A run of text pieces, each a fixed number of times, as one text piece ("ab", "c"{2} -> "abcc"), their comments
      kept; null if any is not text or repeats a varying number of times. */
  RR.mergeText = function (nodes) {
    if (nodes.length < 2 || !nodes.every((n) => n.type === "text" && n.min === n.max && n.max !== null)) return null;
    const t = RR.make("text", { text: nodes.map((n) => n.text.repeat(n.min)).join("") });
    const notes = nodes.map((n) => n.note).filter(Boolean);
    if (notes.length) t.note = notes.join("; ");
    return t;
  };

  /** The Characters piece a run of pieces becomes (see charsSpan), their comments kept; null if it cannot. */
  RR.toChars = function (nodes) {
    const r = RR.charsSpan(nodes);
    if (!r) return null;
    const c = RR.make("chars", Object.assign({}, r.set, { min: r.min, max: r.max }));
    const notes = nodes.map((n) => n.note).filter(Boolean);
    if (notes.length) c.note = notes.join("; ");
    return c;
  };

  /** Where a text changes between letters, digits and other characters: "loc-abc01" -> [3, 4, 7]. */
  RR.textBreaks = function (text) {
    const out = [];
    let at = 0;
    for (const t of text.match(/[A-Za-z]+|[0-9]+|[^A-Za-z0-9]+/g) || []) { at += t.length; if (at < text.length) out.push(at); }
    return out;
  };

  /** A text piece cut at the given positions: the pieces that replace it (in a group if the text repeated, so the
      whole still repeats together). */
  RR.splitText = function (n, at) {
    const cuts = Array.from(new Set(at)).filter((k) => k > 0 && k < n.text.length).sort((a, b) => a - b);
    if (!cuts.length) return null;
    const bounds = [0, ...cuts, n.text.length];
    const parts = bounds.slice(1).map((end, k) => RR.make("text", { text: n.text.slice(bounds[k], end) }));
    if (n.min === 1 && n.max === 1) return parts;
    const g = RR.make("group", { items: parts, min: n.min, max: n.max });
    if (n.lazy) g.lazy = true;
    return [g];
  };

  function commonPrefix(values) {
    let p = values[0] || "";
    for (const v of values) while (!v.startsWith(p)) p = p.slice(0, -1);
    return p;
  }

  /** Values of one length with some characters the same in the same place in all of them: those stay as text. */
  function byPosition(values) {
    const len = values[0].length;
    if (!values.every((v) => v.length === len)) return null;
    const fixed = Array.from({ length: len }, (_, i) => values.every((v) => v[i] === values[0][i]));
    if (!fixed.some(Boolean)) return null;
    const pieces = [];
    for (let i = 0; i < len;) {
      let j = i;
      while (j < len && fixed[j] === fixed[i]) j++;
      pieces.push(fixed[i] ? RR.make("text", { text: values[0].slice(i, j) }) : charsFor(values.map((v) => v.slice(i, j)), true));
      i = j;
    }
    return pieces;
  }

  /** One column of lined-up values -> pieces. */
  function inferColumn(values, notes, where) {
    const distinct = Array.from(new Set(values));
    if (distinct.length === 1) return distinct[0] ? [RR.make("text", { text: distinct[0] })] : [];
    if (distinct.length <= MAX_OPTIONS && (distinct.length < values.length || values.length <= 2)) {
      notes.push(`${where}: ${distinct.length} different values (${distinct.slice().sort().join(", ")}), so one of them`);
      return [RR.make("choice", { options: distinct.slice().sort().map((d) => [RR.make("text", { text: d })]) })];
    }
    const placed = byPosition(values);
    if (placed) {
      const kept = placed.filter((x) => x.type === "text").map((x) => `"${x.text}"`).join(", ");
      notes.push(`${where}: ${kept} in the same place in every value; the rest varies`);
      return placed;
    }
    const pre = commonPrefix(values);
    const suf = commonPrefix(values.map((v) => Array.from(v.slice(pre.length)).reverse().join(""))).split("").reverse().join("");
    const head = pre.length >= 2 ? pre : "", tail = suf.length >= 2 ? suf : "";
    if (head || tail) {
      const middle = values.map((v) => v.slice(head.length, v.length - tail.length));
      notes.push(`${where}: all ${head ? `start with "${head}"` : ""}${head && tail ? " and " : ""}${tail ? `end with "${tail}"` : ""}`);
      const inner = middle.some((m) => m) ? inferColumn(middle, notes, `${where} (middle)`) : [];
      return [head ? RR.make("text", { text: head }) : null, ...inner, tail ? RR.make("text", { text: tail }) : null].filter(Boolean);
    }
    const piece = charsFor(values, true);
    notes.push(`${where}: varies, so ${RR.describeNode(piece)}`);
    return [piece];
  }

  /** The delimiter between two runs: always the same (text), sometimes missing (optional), or one of several. */
  function inferGap(values, record) {
    const distinct = Array.from(new Set(values));
    if (distinct.length === 1) {
      if (!distinct[0]) return [];
      record(distinct[0], "mandatory");
      return [RR.make("text", { text: distinct[0] })];
    }
    const filled = distinct.filter((d) => d).sort();
    const missing = distinct.includes("");
    filled.forEach((d) => record(d, missing ? "optional" : "one of"));
    if (filled.length === 1) return [RR.make("text", { text: filled[0], min: 0, max: 1 })];
    return [RR.make("choice", { options: filled.map((d) => [RR.make("text", { text: d })]).concat(missing ? [[]] : []) })];
  }

  /** Adjacent plain text pieces become one: "web" "-" "a" -> "web-a". */
  function mergeTexts(items) {
    const out = [];
    for (const n of items) {
      const last = out[out.length - 1];
      const plain = (x) => x && x.type === "text" && x.min === 1 && x.max === 1;
      if (plain(n) && plain(last)) last.text += n.text; else out.push(n);
    }
    return out;
  }

  /** Runs never separated by a delimiter (a10, t9r4) that repeat as a whole are one part: one of a few codes,
      rather than one of a few letters, then one of a few digits … */
  function blocks(cuts) {
    const count = cuts[0].runs.length;
    const out = [];
    for (let i = 0; i < count;) {
      let j = i + 1;
      while (j < count && cuts.every((c) => c.gaps[j] === "")) j++;
      const joined = cuts.map((c) => c.runs.slice(i, j).join(""));
      const distinct = new Set(joined).size;
      if (j - i > 1 && distinct <= MAX_OPTIONS && distinct < joined.length) { out.push([i, j]); i = j; }
      else { out.push([i, i + 1]); i++; }
    }
    return out;
  }

  function inferLinedUp(values, notes, label, delimiters, cutter) {
    const cuts = values.map(cutter || cut);
    const count = cuts[0].runs.length;
    const items = [];
    const parts = blocks(cuts);
    parts.forEach(([from, to], k) => {
      const where = k > 0 ? `after "${cuts[0].runs.slice(parts[k - 1][0], parts[k - 1][1]).join("")}"` : "at the start";
      items.push(...inferGap(cuts.map((c) => c.gaps[from]), (sep, how) => note(sep, how, where)));
      items.push(...inferColumn(cuts.map((c) => c.runs.slice(from, to).join("")), notes, `${label}part ${k + 1}`));
    });
    items.push(...inferGap(cuts.map((c) => c.gaps[count]), (sep, how) => note(sep, how, "at the end")));
    return mergeTexts(items);

    function note(sep, how, where) {
      if (!delimiters.has(sep)) delimiters.set(sep, { mandatory: [], optional: [], "one of": [] });
      delimiters.get(sep)[how].push(where);
    }
  }

  /** One line per delimiter: where it is always there and where it is optional. */
  function delimiterNotes(delimiters) {
    return Array.from(delimiters, ([sep, at]) => {
      const n = at.mandatory.length, o = at.optional.length, c = at["one of"].length;
      const parts = [];
      if (n) parts.push(`mandatory in ${n} place${n === 1 ? "" : "s"}`);
      if (o) parts.push(`optional in ${o} place${o === 1 ? "" : "s"} (${at.optional.join(", ")})`);
      if (c) parts.push(`one of several delimiters in ${c} place${c === 1 ? "" : "s"} (${at["one of"].join(", ")})`);
      return { sep, mandatory: n, optional: o, text: `Delimiter "${sep}": ${parts.join("; ")}` };
    });
  }

  /** {pattern, notes, delimiters} from example values (blank lines ignored). */
  RR.infer = function (values) {
    const samples = Array.from(new Set(values.map((v) => v.trim()).filter((v) => v)));
    const seen = samples.join(""), letters = seen.replace(/[^A-Za-z]/g, "");
    hexValues = letters.length >= 8 && HEX_ONLY.test(letters) && /[0-9]/.test(seen);
    try { return infer(samples); } finally { hexValues = false; }
  };

  function infer(samples) {
    const notes = hexValues ? ["every letter is from a to f, so the values look like hex: parts with letters are 0–9 a–f"] : [];
    if (!samples.length) return { pattern: { whole: true, name: "", items: [] }, notes: ["No values to look at."], delimiters: [] };
    const groups = new Map();
    for (const v of samples) {
      const key = cut(v).runs.map(kindOf).join("");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(v);
    }
    notes.push(`${samples.length} value${samples.length === 1 ? "" : "s"}, ${groups.size} shape${groups.size === 1 ? "" : "s"} (by runs of letters and digits)`);
    const delimiters = new Map();
    // values whose letters and digits fall differently (abcd, ab6c, 5bcd) but with the same delimiters between their
    // parts (this-xx-abcd-fd-1234) line up by the delimiters: one path, the parts that mix becoming characters
    const layouts = new Map();
    if (groups.size > 1) {
      for (const v of samples) {
        const key = String(cutByDelimiters(v).runs.length);
        if (!layouts.has(key)) layouts.set(key, []);
        layouts.get(key).push(v);
      }
    }
    const byDelimiters = groups.size > 1 && layouts.size < groups.size && layouts.size <= MAX_OPTIONS;
    const linedUp = (g, label) => {
      const fine = new Set(g.map((v) => cut(v).runs.map(kindOf).join("")));
      return inferLinedUp(g, notes, label, delimiters, fine.size > 1 ? cutByDelimiters : cut);
    };
    let items;
    if (groups.size === 1) items = inferLinedUp(samples, notes, "", delimiters);
    else if (byDelimiters) {
      notes.push(`letters and digits fall differently, so lined up by their delimiters instead${layouts.size === 1 ? "" : ` (${layouts.size} layouts, by how many parts they have)`}`);
      const gs = Array.from(layouts.values());
      items = gs.length === 1 ? linedUp(gs[0], "") : [RR.make("choice", { options: gs.map((g, i) => linedUp(g, `layout ${i + 1}, `)) })];
    } else if (groups.size <= MAX_OPTIONS) {
      const options = Array.from(groups.values()).map((g, i) => inferLinedUp(g, notes, `shape ${i + 1}, `, delimiters));
      items = [RR.make("choice", { options })];
    } else {
      notes.push("too many different shapes to line up: one run of the characters seen");
      items = [charsFor(samples, true)];
    }
    const summary = delimiterNotes(delimiters);
    const coded = new Set();
    items = RR.splitSpecial(items, coded);
    if (coded.size) notes.push(`special characters, each a piece of its own written as its code: ${Array.from(coded).map((c) => `${RR.charInfo(c).shown} (${RR.charInfo(c).code}, ${RR.charEscape(c)})`).join(", ")}`);
    return { pattern: { whole: true, name: "", items }, notes: summary.map((d) => d.text).concat(notes), delimiters: summary };
  };

  // --- colouring -----------------------------------------------------------------------------------
  /** Regex tokens for syntax colouring: [{text, kind}], kind one of
      lit, esc, class, group, alt, quant, anchor, any. Joining the texts gives the regex back. */
  RR.tokens = function (re) {
    const out = [];
    let i = 0;
    const push = (text, kind) => {
      const last = out[out.length - 1];
      if (kind === "lit" && last && last.kind === "lit") last.text += text; else out.push({ text, kind });
    };
    while (i < re.length) {
      const c = re[i];
      if (c === "\\") { push(re.slice(i, i + 2), /[wdsWDSbB]/.test(re[i + 1] || "") ? "class" : "esc"); i += 2; continue; }
      if (c === "[") {
        let j = i + 1;
        if (re[j] === "^") j++;
        while (j < re.length && re[j] !== "]") j += re[j] === "\\" ? 2 : 1;
        push(re.slice(i, j + 1), "class"); i = j + 1; continue;
      }
      if (c === "(") {
        const m = /^\((?:\?(?:<=|<!|=|!|:|P?<[A-Za-z_][A-Za-z0-9_]*>))?/.exec(re.slice(i));
        push(m[0], "group"); i += m[0].length; continue;
      }
      if (c === ")") { push(")", "group"); i++; continue; }
      if (c === "|") { push("|", "alt"); i++; continue; }
      if (c === "^" || c === "$") { push(c, "anchor"); i++; continue; }
      if (c === ".") { push(".", "any"); i++; continue; }
      const q = /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/.exec(re.slice(i));
      if (q) { push(q[0], "quant"); i += q[0].length; continue; }
      push(c, "lit"); i++;
    }
    return out;
  };

  RR.SECTION_COLOURS = 8;

  /** A regex with each top-level piece in its own group, to find which characters each piece matched:
      {re (with indices), groups: [name per piece, or null when the piece is empty]} or null when that cannot be
      done safely (back references count groups, and extra groups would shift them). */
  RR.sectionRegex = function (pattern) {
    // the extra groups would shift the numbers of captures: here every capture gets a name, and \1 becomes \k<name>
    number(pattern); targets = pattern; named = true;
    let frags;
    try { frags = pattern.items.map(RR.nodeRegex); } finally { named = false; }
    if (frags.some((f) => /\\[1-9]/.test(f))) return null;
    const groups = frags.map((f, i) => (f ? `rr_s${i}` : null));
    const body = frags.map((f, i) => (f ? `(?<${groups[i]}>${f})` : "")).join("");
    try { return { re: new RegExp(pattern.whole ? `^${body}$` : body, "d"), groups }; } catch (_) { return null; }
  };

  /** The parts of a value: [{text, section}] with section the piece index (or -1 outside the match), and whether it
      matched. */
  RR.sectionsOf = function (pattern, value, sections) {
    const sr = sections === undefined ? RR.sectionRegex(pattern) : sections;
    const m = sr && sr.re.exec(value);
    if (!m) return { matched: false, parts: [{ text: value, section: -1 }] };
    const marks = [];
    sr.groups.forEach((g, i) => {
      const span = g && m.indices.groups && m.indices.groups[g];
      if (span && span[1] > span[0]) marks.push({ from: span[0], to: span[1], section: i });
    });
    const parts = [];
    let at = 0;
    for (const k of marks) {
      if (k.from > at) parts.push({ text: value.slice(at, k.from), section: -1 });
      parts.push({ text: value.slice(k.from, k.to), section: k.section });
      at = k.to;
    }
    if (at < value.length) parts.push({ text: value.slice(at), section: -1 });
    return { matched: true, parts };
  };

  // --- reading a regex ---------------------------------------------------------------------------
  // RR.parse turns a regex back into pieces so it can be drawn. What has no piece of its own (\b, back references,
  // inline flags …) is kept as a "raw" piece, written as it was, so the regex the diagram gives back still works.

  const WORD = { lower: true, upper: true, digits: true, extra: "_" };
  const SPACE = { lower: false, upper: false, digits: false, extra: " \t\n\r\f\v" };
  const DIGIT = { lower: false, upper: false, digits: true, extra: "" };
  const SHORTHAND = { w: [WORD, "letters, digits or _"], d: [DIGIT, "digits"], s: [SPACE, "white space"] };
  const CONTROL = { t: "\t", n: "\n", r: "\r", f: "\f", v: "\v", 0: "\0" };
  const RANGE_LIMIT = 100; // a range like a-f is spelt out; longer odd ranges are kept as written

  /** {pattern, notes, error}: the pieces of a regex, or an error saying why it cannot be read. */
  RR.parse = function (input) {
    const notes = [];
    let src = String(input || "").trim();
    const slashed = /^\/([\s\S]*)\/([a-z]*)$/.exec(src); // /…/gi as written in code
    if (slashed) {
      src = slashed[1];
      if (slashed[2]) notes.push(`Flags "${slashed[2]}" are not shown in the diagram${slashed[2].includes("i") ? " (i: upper and lower case match each other)" : ""}.`);
    }
    // verbose form: (?x) at the start, an x flag, or a regex written over several lines with # comments
    const xflag = /^\(\?([a-z]*)x([a-z]*)\)/.exec(src);
    if (xflag) src = (xflag[1] + xflag[2] ? `(?${xflag[1]}${xflag[2]})` : "") + src.slice(xflag[0].length);
    let verbose = null; // its comments, to be put on the pieces they describe
    if (xflag || (slashed && slashed[2].includes("x")) || /\n/.test(src)) {
      verbose = RR.compactLayout(src);
      src = verbose.src;
      notes.push(`Written in verbose form: its spaces and line breaks are left out${verbose.comments.length ? ", and each # comment is shown over the piece its line starts" : ""}.`);
    }
    const shifts = [];
    src = RR.fromPython(src, notes, shifts);
    const moved = (o) => o + shifts.filter((x) => x.at < o).reduce((t, x) => t + x.d, 0);
    const lineStarts = verbose ? verbose.lines.map(moved) : [];
    const lineOf = (o) => { let k = 0; while (k + 1 < lineStarts.length && lineStarts[k + 1] <= o) k++; return k; };
    const pos = new Map(); // piece -> { at, end }: where it is in the regex, to find the piece a comment is about
    if (!src) return { pattern: null, notes, error: "Paste a regex to draw it." };
    try { new RegExp(src); } catch (e) { return { pattern: null, notes, error: `Not a valid regex: ${e.message.replace(/^Invalid regular expression: /, "")}` }; }
    let i = 0;
    const backrefs = /\\[1-9]/.test(src.replace(/\\\\/g, "")); // a numbered group is then kept as a capture
    const captures = [];   // capture groups in the order they open (null: one not kept as a group)
    const refs = [];       // "same text again" pieces, pointed at their group at the end
    const seen = new Set();
    const note = (key, text) => { if (!seen.has(key)) { seen.add(key); notes.push(text); } };
    const peek = (k = 0) => src[i + k];
    const eat = (t) => (src.startsWith(t, i) ? ((i += t.length), true) : false);

    function alternatives() {
      const options = [sequence()];
      while (eat("|")) options.push(sequence());
      return options;
    }

    function sequence() {
      const items = [];
      while (i < src.length && peek() !== "|" && peek() !== ")") {
        const start = i;
        let atom = atomAt();
        const q = quantifier();
        if (q) {
          if (atom.length !== 1) atom = [RR.make("group", { items: atom })];
          const n = atom[0];
          if (n.type === "group" && n.look) note("look-q", "A repeated check (?=…) is the same as checking once.");
          else if (n.min !== 1 || n.max !== 1) atom = [RR.make("group", { items: atom, min: q.min, max: q.max })];
          else Object.assign(n, { min: q.min, max: q.max });
          const held = atom[0];
          if (q.lazy && !RR.fixed(held) && held.min !== held.max) {
            held.lazy = true;
            note("lazy", `"${src.slice(start, i)}": the ? after a repeat makes it lazy: as few as possible. It does not change which values match, but it can change which part of a longer text is picked (and so what a group captures).`);
          }
        }
        for (const n of atom) if (!pos.has(n)) pos.set(n, { at: start, end: i });
        if (atom.length === 1) pos.get(atom[0]).end = i; // (?:ab)? kept as the piece ab: it ends after the )?
        items.push(...atom);
      }
      return merge(items);
    }

    /** Neighbouring single characters become one text piece: l o c -> "loc". */
    function merge(items) {
      const out = [];
      for (const n of items) {
        const last = out[out.length - 1];
        const plain = (x) => x && x.type === "text" && x.min === 1 && x.max === 1;
        // in a verbose regex, text on different lines stays apart (each line can have its own comment)
        const apart = verbose && last && pos.has(n) && pos.has(last) && lineOf(pos.get(n).at) !== lineOf(pos.get(last).at);
        const pair = plain(n) && plain(last) && /[\ud800-\udbff]$/.test(last.text) && /^[\udc00-\udfff]$/.test(n.text); // an emoji, read as two halves
        if (pair) last.text += n.text;
        else if (plain(n) && plain(last) && !apart && !RR.isCodePiece(n) && !RR.isCodePiece(last) && !/[\ud800-\udbff]$/.test(last.text)) last.text += n.text;
        else out.push(n);
      }
      return out;
    }

    function quantifier() {
      let q = null;
      const c = peek();
      if (c === "?") q = { min: 0, max: 1, len: 1 };
      else if (c === "*") q = { min: 0, max: null, len: 1 };
      else if (c === "+") q = { min: 1, max: null, len: 1 };
      else if (c === "{") {
        const m = /^\{(\d+)(?:(,)(\d*))?\}/.exec(src.slice(i));
        if (m) q = { min: +m[1], max: m[2] ? (m[3] ? +m[3] : null) : +m[1], len: m[0].length };
      }
      if (!q) return null;
      i += q.len;
      q.lazy = eat("?");
      return q;
    }

    /** A list of pieces (usually one) for the next atom. */
    function atomAt() {
      const c = src[i++];
      if (c === "(") return groupAt();
      if (c === "[") return [classAt()];
      if (c === ".") return [RR.make("any")];
      if (c === "^" || c === "$") return [RR.make("edge", { at: c === "^" ? "start" : "end" })];
      if (c === "\\") return [escapeAt(false)];
      return [RR.make("text", { text: c })];
    }

    function groupAt() {
      let look = "", name = "", plain = false;
      const begin = i - 1;
      if (eat("?:")) plain = true;
      else if (eat("?=")) look = "ahead";
      else if (eat("?!")) look = "notAhead";
      else if (eat("?<=")) look = "behind";
      else if (eat("?<!")) look = "notBehind";
      else if (peek() === "?" && /^\?P?<([A-Za-z_][A-Za-z0-9_]*)>/.test(src.slice(i))) {
        const m = /^\?P?<([A-Za-z_][A-Za-z0-9_]*)>/.exec(src.slice(i));
        name = m[1]; i += m[0].length;
      } else if (peek() === "?") { // (?i) and other things this page does not know: keep the group as written
        let depth = 1, j = i;
        for (; j < src.length && depth; j++) {
          if (src[j] === "\\") { j++; continue; }
          if (src[j] === "(") depth++;
          if (src[j] === ")") depth--;
        }
        i = j;
        note(`raw${src.slice(begin, j)}`, `${src.slice(begin, j)} is kept as written.`);
        return [RR.make("raw", { re: src.slice(begin, j) })];
      }
      const slot = !look && (name || !plain) ? captures.push(null) - 1 : -1; // numbered in the order they open
      const options = alternatives();
      eat(")");
      let items = options.length > 1 ? [RR.make("choice", { options: tidyOptions(options) })] : options[0];
      if (look) {
        note(`look${look}`, `${RR.LOOKS[look][0]}…): a check that the text is ${RR.LOOKS[look][1]} something; it matches no characters itself.`);
        return [RR.make("group", { look, items })];
      }
      if (name) {
        note(`name${name}`, `(?<${name}>…) saves what it matches under the name "${name}".`);
        return [(captures[slot] = RR.make("group", { name, items }))];
      }
      if (!plain && backrefs) {
        note("captured", "( … ) is kept as a numbered capture (group 1, 2 …), because a \\1 … refers back to it.");
        return [(captures[slot] = RR.make("group", { capture: true, items }))];
      }
      if (!plain) note("numbered", "A numbered capture group ( … ) is drawn as a plain group: it matches the same.");
      return items; // the group only kept them together: a quantifier after it groups them again
    }

    /** An option that is empty means the choice can be left out: keep one empty option, last. */
    function tidyOptions(options) {
      const filled = options.filter((o) => o.length);
      return filled.length < options.length ? filled.concat([[]]) : filled;
    }

    function escapeAt(inClass) {
      const c = src[i++];
      if (SHORTHAND[c]) {
        note(`sh${c}`, `\\${c} means ${SHORTHAND[c][1]}.`);
        return RR.make("chars", Object.assign({}, SHORTHAND[c][0]));
      }
      if (SHORTHAND[c.toLowerCase()]) {
        note(`sh${c}`, `\\${c} means anything except ${SHORTHAND[c.toLowerCase()][1]}.`);
        return RR.make("chars", Object.assign({}, SHORTHAND[c.toLowerCase()][0], { not: true }));
      }
      if (CONTROL[c] !== undefined && !(c === "0" && /[0-9]/.test(peek() || ""))) return RR.make("text", { text: CONTROL[c] });
      if (c === "x" && /^[0-9A-Fa-f]{2}/.test(src.slice(i))) { i += 2; return RR.make("text", { text: String.fromCharCode(parseInt(src.slice(i - 2, i), 16)) }); }
      if (c === "u" && /^[0-9A-Fa-f]{4}/.test(src.slice(i))) { i += 4; return RR.make("text", { text: String.fromCharCode(parseInt(src.slice(i - 4, i), 16)) }); }
      if (!inClass && (c === "b" || c === "B")) {
        if (c === "b") note("b", "\\b is a word boundary: between a letter, digit or _ and anything else.");
        return RR.make("edge", { at: c === "b" ? "word" : "notWord" });
      }
      if (!inClass && /[1-9]/.test(c)) {
        let ref = c;
        while (/[0-9]/.test(peek() || "")) ref += src[i++];
        note(`ref${ref}`, `\\${ref} means the same text as capture group ${ref} matched: drawn as "same as group ${ref}", with a dotted line back to the group.`);
        const n = RR.make("ref", { to: null });
        refs.push({ n, num: +ref, written: `\\${ref}` });
        return n;
      }
      if (!inClass && c === "k" && /^<[A-Za-z_][A-Za-z0-9_]*>/.test(src.slice(i))) {
        const m = /^<[A-Za-z_][A-Za-z0-9_]*>/.exec(src.slice(i));
        i += m[0].length;
        note(`k${m[0]}`, `\\k${m[0]} means the same text as the group "${m[0].slice(1, -1)}" matched.`);
        const n = RR.make("ref", { to: null });
        refs.push({ n, name: m[0].slice(1, -1), written: `\\k${m[0]}` });
        return n;
      }
      if (inClass && c === "b") return RR.make("text", { text: "\b" });
      return RR.make("text", { text: c }); // \. \- \\ …: the character itself
    }

    function classAt() {
      const begin = i - 1;
      const set = { lower: false, upper: false, digits: false, extra: "", not: eat("^") };
      const add = (n) => {
        if (n.type === "chars") {
          if (n.not) return false;
          set.lower = set.lower || n.lower; set.upper = set.upper || n.upper; set.digits = set.digits || n.digits;
          set.extra += n.extra;
        } else set.extra += n.text;
        return true;
      };
      let ok = true;
      while (i < src.length && peek() !== "]") {
        const a = peek() === "\\" ? (i++, escapeAt(true)) : RR.make("text", { text: src[i++] });
        if (peek() === "-" && src[i + 1] !== "]" && src[i + 1] !== undefined && a.type === "text") {
          i++;
          const b = peek() === "\\" ? (i++, escapeAt(true)) : RR.make("text", { text: src[i++] });
          if (b.type !== "text") { ok = false; continue; }
          const from = a.text.charCodeAt(0), to = b.text.charCodeAt(0);
          if (a.text === "a" && b.text === "z") set.lower = true;
          else if (a.text === "A" && b.text === "Z") set.upper = true;
          else if (a.text === "0" && b.text === "9") set.digits = true;
          else if (to - from < RANGE_LIMIT) for (let k = from; k <= to; k++) set.extra += String.fromCharCode(k);
          else ok = false;
        } else if (!add(a)) ok = false;
      }
      eat("]");
      const written = src.slice(begin, i);
      if (!ok) {
        note(`raw${written}`, `${written} is kept as written.`);
        return RR.make("raw", { re: written });
      }
      // spelt-out letters or digits that make a whole range are the range: [abcdefghijklmnopqrstuvwxyz]
      for (const [key, all] of [["lower", "abcdefghijklmnopqrstuvwxyz"], ["upper", "ABCDEFGHIJKLMNOPQRSTUVWXYZ"], ["digits", "0123456789"]]) {
        if (Array.from(all).every((ch) => set.extra.includes(ch))) { set[key] = true; }
        if (set[key]) set.extra = Array.from(set.extra).filter((ch) => !all.includes(ch)).join("");
      }
      set.extra = Array.from(new Set(Array.from(set.extra))).join("");
      if (set.not) note("not", `[^…] means any character except those listed.`);
      return RR.make("chars", set);
    }

    let items = alternatives();
    const options = items;
    items = options.length > 1 ? [RR.make("choice", { options: tidyOptions(options) })] : options[0];
    let whole = false;
    const edgeNotes = {};
    // each # comment goes on the piece it is about: the outermost piece its line starts (a comment on a line of its
    // own: the next piece); a line that only closes a group (")?  # end of …") gives it to the piece that ends there
    // if that has none
    if (verbose) {
      const order = [];
      walk(items, (n) => { if (pos.has(n)) order.push(n); });
      const add = (n, text) => { n.note = n.note ? `${n.note}\n${text}` : text; };
      if (verbose.comments.some((c) => c.header))
        notes.push("The comment block at the top (before a blank line) is a header about the whole regex: it is not put on a piece.");
      for (const c of verbose.comments) {
        if (c.header) continue;
        const at = moved(c.at), from = moved(c.lineStart);
        if (c.own) { const n = order.find((m) => pos.get(m).at >= at); if (n) add(n, c.text); continue; }
        const starts = order.find((m) => pos.get(m).at >= from && pos.get(m).at < at);
        if (starts) { add(starts, c.text); continue; }
        const closes = order.find((m) => pos.get(m).end > from && pos.get(m).end <= at);
        if (closes && !closes.note) add(closes, c.text);
      }
    }
    // ^…$ around everything: the whole value
    // point each \1 or \k<name> at its group; one that points at nothing stays as written
    for (const r of refs) {
      const g = r.name ? captures.find((c) => c && c.name === r.name) : captures[r.num - 1];
      if (g) r.n.to = g.id;
      else { r.n.type = "raw"; r.n.re = r.written; delete r.n.to; }
    }
    const isEdge = (n, at) => n && n.type === "edge" && n.at === at;
    if (isEdge(items[0], "start") && isEdge(items[items.length - 1], "end") && items.length >= 2) {
      if (items[0].note) edgeNotes.startNote = items[0].note;          // drawn over the start and end of the diagram
      if (items[items.length - 1].note) edgeNotes.endNote = items[items.length - 1].note;
      items = items.slice(1, -1);
      whole = true;
      notes.unshift("^ … $: the whole value must match, not just part of it.");
    }
    let name = "";
    const pointedAt = (g) => refs.some((r) => r.n.to === g.id);
    if (items.length === 1 && items[0].type === "group" && items[0].name && items[0].min === 1 && items[0].max === 1 && !pointedAt(items[0])) {
      name = items[0].name;
      if (items[0].note) edgeNotes.startNote = edgeNotes.startNote ? `${edgeNotes.startNote}\n${items[0].note}` : items[0].note;
      items = items[0].items;
    }
    const pattern = Object.assign({ whole, name, items }, edgeNotes);
    if (verbose) dropAutoNotes(pattern);
    return { pattern, notes, error: null, source: src };
  };

  /** A verbose (x) regex without its layout: white space and # comments outside [ … ] are left out; an escaped
      space or # (\\  \\#) is kept, as the character. */
  RR.compact = (src) => RR.compactLayout(src).src;

  /** RR.compact, and where its comments and lines were: { src, comments: [{ text, at, lineStart, own }], lines }.
      Offsets are in the compact regex: `at` is where the comment was, `lineStart` where its line's regex starts
      (`own`: the comment is the whole line); `lines` holds where each line's regex starts. */
  RR.compactLayout = function (src) {
    let out = "", inClass = false, lineStart = 0, filled = false;
    const comments = [], lines = [0];
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (c === "\\") {
        const next = src[i + 1];
        filled = true;
        if (next === undefined) { out += c; break; }
        out += c + next;
        i++;
      } else if (inClass) { out += c; if (c === "]") inClass = false; }
      else if (c === "[") { filled = true; out += c; inClass = true; if (src[i + 1] === "^") out += src[++i]; if (src[i + 1] === "]") out += src[++i]; }
      else if (c === "\n") {
        // a blank line after comments before any regex: those comments are a header, about the whole thing
        if (!filled && !out.length && comments.length) comments.forEach((k) => { k.header = true; });
        lineStart = out.length; lines.push(lineStart); filled = false;
      }
      else if (/\s/.test(c)) continue;
      else if (c === "#") {
        const end = src.indexOf("\n", i);
        const text = src.slice(i + 1, end < 0 ? src.length : end).trim();
        if (text) comments.push({ text, at: out.length, lineStart, own: out.length === lineStart });
        filled = true;
        i = (end < 0 ? src.length : end) - 1; // the line break itself starts the next line
      }
      else { out += c; filled = true; }
    }
    return { src: out, comments, lines };
  };

  /** Python's spellings JavaScript does not take: (?P<name>…) and (?P=name). */
  RR.fromPython = function (src, notes, shifts) {
    let out = "", inClass = false, changed = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (c === "\\") { out += c + (src[i + 1] || ""); i++; continue; }
      if (inClass) { out += c; if (c === "]") inClass = false; continue; }
      if (c === "[") { out += c; inClass = true; if (src[i + 1] === "^") out += src[++i]; if (src[i + 1] === "]") out += src[++i]; continue; }
      const m = c === "(" && /^\(\?P(<|=)([A-Za-z_][A-Za-z0-9_]*)(>|\))/.exec(src.slice(i));
      if (m && (m[1] === "<") === (m[3] === ">")) {
        const put = m[1] === "<" ? `(?<${m[2]}>` : `\\k<${m[2]}>`;
        if (shifts) shifts.push({ at: i, d: put.length - m[0].length }); // so offsets found before can be moved
        out += put;
        i += m[0].length - 1;
        changed = true;
      } else out += c;
    }
    if (changed && notes) notes.push("(?P<name>…) and (?P=name) are Python's way of writing (?<name>…) and \\k<name>.");
    return out;
  };

  // --- starting points -------------------------------------------------------------------------
  RR.presets = {
    "Your example: loc-abc-wxyz": () => ({ whole: true, name: "", items: [
      RR.make("text", { text: "loc" }), RR.make("text", { text: "-" }),
      RR.make("choice", { options: [[RR.make("text", { text: "abc" })], [RR.make("text", { text: "def" })]] }),
      RR.make("text", { text: "-" }), RR.make("chars", { min: 4, max: 4 })] }),
    "Resource group: rg-<app>-<env>": () => ({ whole: true, name: "resource_group", items: [
      RR.make("text", { text: "rg-" }), RR.make("chars", { digits: true, min: 2, max: 12 }), RR.make("text", { text: "-" }),
      RR.make("choice", { options: [[RR.make("text", { text: "dev" })], [RR.make("text", { text: "tst" })], [RR.make("text", { text: "prd" })]] }),
      RR.make("choice", { options: [[RR.make("text", { text: "-" }), RR.make("chars", { lower: false, digits: true, min: 2, max: 2 })], []] })] }),
    "Storage account: st + 3–22 letters/digits": () => ({ whole: true, name: "storage_account", items: [
      RR.make("text", { text: "st" }), RR.make("chars", { digits: true, min: 3, max: 22 })] }),
    "Empty": () => ({ whole: true, name: "", items: [] }),
  };
})((window.RR = window.RR || {}));
