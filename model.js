/* Railroad regex builder: the model and everything computed from it (no DOM).

   A pattern is a sequence of pieces. Each piece:
     { id, type: "text" | "choice" | "group" | "chars" | "any", min, max (null = no limit), ... }
       text:   { text }                                  exact characters
       choice: { options: [sequence, ...] }              one of several sequences (an empty one = may be left out)
       group:  { items: sequence }                       several pieces treated as one, e.g. to repeat them together
       chars:  { lower, upper, digits, extra }           one character from these sets, e.g. [a-z0-9_-]
       any:    {}                                        any single character
   The whole pattern: { items: sequence, whole: bool (match the whole value), name: "" (optional capture name) } */
(function (RR) {
  "use strict";

  let nextId = 1;
  RR.newId = () => `n${nextId++}`;
  RR.syncIds = (pattern) => walk(pattern.items, (n) => { const k = +String(n.id).slice(1); if (k >= nextId) nextId = k + 1; });

  RR.make = function (type, fields) {
    const base = { id: RR.newId(), type, min: 1, max: 1 };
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
  const escText = (s) => s.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  const escClass = (s) => s.replace(/[\\\]^[-]/g, "\\$&");

  RR.quantifier = function (min, max) {
    if (min === 1 && max === 1) return "";
    if (min === 0 && max === 1) return "?";
    if (min === 0 && max === null) return "*";
    if (min === 1 && max === null) return "+";
    if (max === null) return `{${min},}`;
    if (min === max) return `{${min}}`;
    return `{${min},${max}}`;
  };

  function charClass(n) {
    const parts = [];
    if (n.lower) parts.push("a-z");
    if (n.upper) parts.push("A-Z");
    if (n.digits) parts.push("0-9");
    const extra = Array.from(new Set(Array.from(n.extra || ""))).join("");
    if (!parts.length && extra.length === 1) return escText(extra); // a single character needs no class
    if (!parts.length && !extra) return "(?!)"; // nothing allowed: matches nothing
    return `[${parts.join("")}${escClass(extra)}]`;
  }

  // One character, an escaped character, a class or a group: a quantifier can follow it directly.
  const ATOMIC = /^(?:\\.|[^\\[\](){}|?*+^$]|\[(?:\\.|[^\]\\])*\]|\((?:\?:)?[^()]*\))$/;

  /** {re, atomic}: atomic means a quantifier can follow it directly. */
  function core(n) {
    if (n.type === "text") {
      const re = escText(n.text || "");
      return { re, atomic: ATOMIC.test(re) };
    }
    if (n.type === "chars") return { re: charClass(n), atomic: true };
    if (n.type === "any") return { re: ".", atomic: true };
    if (n.type === "group") { const re = RR.toRegexBody(n.items); return { re, atomic: ATOMIC.test(re) }; }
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
    const { min, max } = RR.effectiveRepeat(n);
    const q = RR.quantifier(min, max);
    if (!q) return c.re;
    return (c.atomic ? c.re : `(?:${c.re})`) + q;
  };

  RR.toRegexBody = (items) => items.map(RR.nodeRegex).join("");

  RR.toRegex = function (pattern) {
    let body = RR.toRegexBody(pattern.items);
    if (pattern.name) body = `(?<${pattern.name}>${body})`;
    return pattern.whole ? `^${body}$` : body;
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
    if (extra.length) names.push(extra.length === 1 ? quote(extra[0]) : `any of ${quote(extra.join(""))}`);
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
    if (n.type === "text") what = n.text ? quote(n.text) : "(nothing yet)";
    else if (n.type === "any") what = min === 1 && max === 1 ? "any character" : "characters of any kind";
    else if (n.type === "chars") {
      const names = setNames(n);
      const single = min === 1 && max === 1;
      what = names.length ? (single ? "one of " : "") + names.join(" or ") : "(no characters chosen)";
    } else if (n.type === "group") {
      const inner = RR.describe(n.items);
      what = !n.items.length ? "(an empty group)" : n.items.length === 1 ? inner : `(${inner})`;
    } else {
      const alts = n.options.map((o) => RR.describe(o)).filter((d) => d);
      what = alts.length ? `one of ${alts.join(" or ")}` : "(no options yet)";
    }
    if (!count) return what;
    if (count === "optionally") return `optionally ${what}`;
    if (n.type === "text" || n.type === "choice" || n.type === "group") return `${what} ${count === "any number of" ? "any number of times" : count + " times"}`;
    return `${count} ${what}`;
  };

  /** "\"loc\", then \"-\", then one of \"abc\" or \"def\"" */
  RR.describe = (items) => items.map(RR.describeNode).join(", then ");

  RR.sentence = function (pattern) {
    if (!pattern.items.length) return "Nothing yet: click + to add the first piece.";
    const body = RR.describe(pattern.items);
    return pattern.whole ? `The whole value is ${body}.` : `Finds ${body}, anywhere in the text.`;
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
      else if (n.type === "chars") { const p = pool(n); if (p) out += p[Math.floor(rand() * p.length)]; }
      else if (n.type === "group") out += genItems(n.items, rand);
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
    for (let tries = 0; tries < count * 20 && seen.size < count; tries++) seen.add(genItems(pattern.items, r));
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

  function charsFor(values) {
    const all = values.join("");
    const lengths = values.map((v) => v.length);
    const n = { lower: /[a-z]/.test(all), upper: /[A-Z]/.test(all), digits: /[0-9]/.test(all),
      extra: Array.from(new Set(all.replace(/[A-Za-z0-9]/g, ""))).join("") };
    if (!n.lower && !n.upper && !n.digits && !n.extra) n.lower = true;
    return RR.make("chars", Object.assign(n, { min: Math.min(...lengths), max: Math.max(...lengths) }));
  }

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
      pieces.push(fixed[i] ? RR.make("text", { text: values[0].slice(i, j) }) : charsFor(values.map((v) => v.slice(i, j))));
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
    const piece = charsFor(values);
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

  function inferLinedUp(values, notes, label, delimiters) {
    const cuts = values.map(cut);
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
    const notes = [];
    if (!samples.length) return { pattern: { whole: true, name: "", items: [] }, notes: ["No values to look at."], delimiters: [] };
    const groups = new Map();
    for (const v of samples) {
      const key = cut(v).runs.map(kindOf).join("");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(v);
    }
    notes.push(`${samples.length} value${samples.length === 1 ? "" : "s"}, ${groups.size} shape${groups.size === 1 ? "" : "s"} (by runs of letters and digits)`);
    const delimiters = new Map();
    let items;
    if (groups.size === 1) items = inferLinedUp(samples, notes, "", delimiters);
    else if (groups.size <= MAX_OPTIONS) {
      const options = Array.from(groups.values()).map((g, i) => inferLinedUp(g, notes, `shape ${i + 1}, `, delimiters));
      items = [RR.make("choice", { options })];
    } else {
      notes.push("too many different shapes to line up: one run of the characters seen");
      items = [charsFor(samples)];
    }
    const summary = delimiterNotes(delimiters);
    return { pattern: { whole: true, name: "", items }, notes: summary.map((d) => d.text).concat(notes), delimiters: summary };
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
