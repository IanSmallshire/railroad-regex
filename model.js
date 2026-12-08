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
  // Values are cut at separators (anything not a letter or digit). Values with the same separators line up part by
  // part; a part is fixed text when every value agrees, one of a few options when values repeat, and otherwise a run of
  // characters of the kinds seen, with the lengths seen. A part whose values all share a letters-then-digits shape (app01,
  // web02) is split the same way. Values with different separators become options of a choice.

  const MAX_OPTIONS = 6;

  function splitSeparators(v) {
    const parts = [], seps = [];
    let cur = "";
    for (const ch of v) {
      if (/[A-Za-z0-9]/.test(ch)) cur += ch;
      else { parts.push(cur); seps.push(ch); cur = ""; }
    }
    parts.push(cur);
    return { parts, seps };
  }

  /** "app01" -> ["app", "01"]: runs of letters and of digits. */
  const runs = (v) => v.match(/[A-Za-z]+|[0-9]+/g) || [];
  const runShape = (v) => runs(v).map((r) => (/[0-9]/.test(r[0]) ? "9" : "a")).join("");

  function charsFor(values) {
    const all = values.join("");
    const lengths = values.map((v) => v.length);
    const n = { lower: /[a-z]/.test(all), upper: /[A-Z]/.test(all), digits: /[0-9]/.test(all),
      extra: Array.from(new Set(all.replace(/[A-Za-z0-9]/g, ""))).join("") };
    if (!n.lower && !n.upper && !n.digits && !n.extra) n.lower = true;
    return RR.make("chars", Object.assign(n, { min: Math.min(...lengths), max: Math.max(...lengths) }));
  }

  /** One column of aligned values -> one or more pieces. */
  function inferColumn(values, notes, where, splitRuns) {
    const distinct = Array.from(new Set(values));
    if (distinct.length === 1) return distinct[0] ? [RR.make("text", { text: distinct[0] })] : [];
    const repeats = distinct.length < values.length;
    if (distinct.length <= MAX_OPTIONS && (repeats || values.length <= 2)) {
      notes.push(`${where}: ${distinct.length} different values, so one of them`);
      const options = distinct.filter((d) => d).sort().map((d) => [RR.make("text", { text: d })]);
      if (distinct.includes("")) options.push([]);
      return [RR.make("choice", { options })];
    }
    if (splitRuns) {
      const shapes = new Set(values.map(runShape));
      const shape = values.length ? runShape(values[0]) : "";
      if (shapes.size === 1 && shape.length > 1 && values.every((v) => runs(v).join("") === v)) {
        notes.push(`${where}: every value is ${shape.replace(/a/g, "letters ").replace(/9/g, "digits ").trim().replace(/ /g, " then ")}`);
        const cols = shape.split("").map((_, i) => values.map((v) => runs(v)[i]));
        return cols.flatMap((col, i) => inferColumn(col, notes, `${where}, run ${i + 1}`, false));
      }
    }
    // a common start or end of 2+ characters stays fixed text: st + prdlake / devlake / tstraw
    const pre = commonPrefix(values), suf = commonPrefix(values.map((v) => v.slice(pre.length).split("").reverse().join(""))).split("").reverse().join("");
    const head = pre.length >= 2 ? pre : "", tail = suf.length >= 2 ? suf : "";
    if (head || tail) {
      const middle = values.map((v) => v.slice(head.length, v.length - tail.length));
      notes.push(`${where}: all ${head ? `start with "${head}"` : ""}${head && tail ? " and " : ""}${tail ? `end with "${tail}"` : ""}`);
      const inner = middle.some((m) => m) ? inferColumn(middle, notes, `${where} (middle)`, false) : [];
      return [head ? RR.make("text", { text: head }) : null, ...inner, tail ? RR.make("text", { text: tail }) : null].filter(Boolean);
    }
    const piece = charsFor(values);
    notes.push(`${where}: varies, so ${RR.describeNode(piece)}`);
    return [piece];
  }

  function commonPrefix(values) {
    let p = values[0] || "";
    for (const v of values) while (!v.startsWith(p)) p = p.slice(0, -1);
    return p;
  }

  function inferAligned(values, notes, label) {
    const split = values.map(splitSeparators);
    const seps = split[0].seps;
    const items = [];
    for (let i = 0; i <= seps.length; i++) {
      items.push(...inferColumn(split.map((x) => x.parts[i]), notes, `${label}part ${i + 1}`, true));
      if (i < seps.length) {
        const last = items[items.length - 1];
        if (last && last.type === "text" && last.min === 1 && last.max === 1) last.text += seps[i]; // "loc" + "-" -> "loc-"
        else items.push(RR.make("text", { text: seps[i] }));
      }
    }
    return items;
  }

  /** {pattern, notes} from example values (blank lines ignored). */
  RR.infer = function (values) {
    const samples = Array.from(new Set(values.map((v) => v.trim()).filter((v) => v)));
    const notes = [];
    if (!samples.length) return { pattern: { whole: true, name: "", items: [] }, notes: ["No values to look at."] };
    const groups = new Map();
    for (const v of samples) {
      const key = splitSeparators(v).seps.join("\u0000");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(v);
    }
    notes.push(`${samples.length} value${samples.length === 1 ? "" : "s"}, ${groups.size} shape${groups.size === 1 ? "" : "s"} (by separators)`);
    let items;
    if (groups.size === 1) items = inferAligned(samples, notes, "");
    else if (groups.size <= MAX_OPTIONS) {
      const options = Array.from(groups.values()).map((g, i) => inferAligned(g, notes, `shape ${i + 1}, `));
      items = [RR.make("choice", { options })];
    } else {
      notes.push("too many different shapes to line up: one run of the characters seen");
      items = [charsFor(samples)];
    }
    return { pattern: { whole: true, name: "", items }, notes };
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
