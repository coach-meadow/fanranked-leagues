/**
 * Commissioner formula categories (custom scoring categories, Fantrax
 * Premium parity): a tiny arithmetic language over stat keys.
 *
 *   formula := expr
 *   expr    := term (("+" | "-") term)*
 *   term    := unary (("*" | "/") unary)*
 *   unary   := "-" unary | atom
 *   atom    := number | statKey | "(" expr ")"
 *
 * A stat key is letters, digits and underscores ("HR", "K_P", "2B"). A token
 * that starts with digits and runs into a letter is a key ("2B", "3B"), so
 * "2*B" and "2B" mean different things. Hand-written recursive descent: no
 * eval, no Function, nothing that can reach the runtime. Division by zero
 * yields null, and null spreads to the whole result, the way AVG is null
 * with no at bats.
 */

export type FormulaNode =
  | { t: "num"; v: number }
  | { t: "key"; k: string }
  | { t: "neg"; a: FormulaNode }
  | { t: "op"; op: "+" | "-" | "*" | "/"; a: FormulaNode; b: FormulaNode };

type Token = { t: "num"; v: number } | { t: "key"; k: string } | { t: "sym"; s: string };

export const FORMULA_MAX_LENGTH = 200;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === " " || ch === "\t") { i++; continue; }
    if ("+-*/()".includes(ch)) { out.push({ t: "sym", s: ch }); i++; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^(\d+(\.\d+)?|\.\d+)/.exec(src.slice(i));
      if (!m) throw new Error(`Unexpected "${ch}"`);
      const next = src[i + m[0].length];
      if (next != null && /[A-Za-z_]/.test(next) && !m[0].includes(".")) {
        const k = /^[0-9]+[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))![0];
        out.push({ t: "key", k: k.toUpperCase() });
        i += k.length;
        continue;
      }
      out.push({ t: "num", v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const k = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))![0];
      out.push({ t: "key", k: k.toUpperCase() });
      i += k.length;
      continue;
    }
    throw new Error(`"${ch}" is not allowed`);
  }
  return out;
}

/** Parse a formula to a tree. Throws Error with a plain message on bad input. */
export function parseFormula(src: string): FormulaNode {
  const text = String(src ?? "").trim();
  if (!text) throw new Error("Formula is empty");
  if (text.length > FORMULA_MAX_LENGTH) throw new Error(`Formula is longer than ${FORMULA_MAX_LENGTH} characters`);
  const toks = tokenize(text);
  let p = 0;
  let depth = 0;
  const peek = () => toks[p];
  const isSym = (s: string) => { const t = toks[p]; return t != null && t.t === "sym" && t.s === s; };

  const expr = (): FormulaNode => {
    let left = term();
    while (isSym("+") || isSym("-")) {
      const op = (toks[p++] as { s: "+" | "-" }).s;
      left = { t: "op", op, a: left, b: term() };
    }
    return left;
  };
  const term = (): FormulaNode => {
    let left = unary();
    while (isSym("*") || isSym("/")) {
      const op = (toks[p++] as { s: "*" | "/" }).s;
      left = { t: "op", op, a: left, b: unary() };
    }
    return left;
  };
  const unary = (): FormulaNode => {
    if (isSym("-")) { p++; return { t: "neg", a: unary() }; }
    return atom();
  };
  const atom = (): FormulaNode => {
    const tok = peek();
    if (!tok) throw new Error("Formula ends too soon");
    if (tok.t === "num") { p++; return { t: "num", v: tok.v }; }
    if (tok.t === "key") { p++; return { t: "key", k: tok.k }; }
    if (tok.s === "(") {
      if (++depth > 20) throw new Error("Too many nested parentheses");
      p++;
      const inner = expr();
      if (!isSym(")")) throw new Error("Missing closing parenthesis");
      p++;
      depth--;
      return inner;
    }
    throw new Error(`Unexpected "${tok.s}"`);
  };

  const tree = expr();
  if (p < toks.length) {
    const t = toks[p];
    throw new Error(`Unexpected "${t.t === "sym" ? t.s : t.t === "key" ? t.k : t.v}"`);
  }
  return tree;
}

/** Every stat key a formula reads. */
export function formulaKeys(node: FormulaNode, out: Set<string> = new Set()): Set<string> {
  if (node.t === "key") out.add(node.k);
  else if (node.t === "neg") formulaKeys(node.a, out);
  else if (node.t === "op") { formulaKeys(node.a, out); formulaKeys(node.b, out); }
  return out;
}

/** Evaluate a parsed formula. `resolve` supplies a key's value (null = undefined, e.g. a rate with no base). */
export function evalFormula(node: FormulaNode, resolve: (key: string) => number | null): number | null {
  switch (node.t) {
    case "num": return node.v;
    case "key": return resolve(node.k);
    case "neg": { const a = evalFormula(node.a, resolve); return a == null ? null : -a; }
    case "op": {
      const a = evalFormula(node.a, resolve);
      const b = evalFormula(node.b, resolve);
      if (a == null || b == null) return null;
      if (node.op === "+") return a + b;
      if (node.op === "-") return a - b;
      if (node.op === "*") return a * b;
      if (Math.abs(b) < 1e-12) return null;
      const v = a / b;
      return Number.isFinite(v) ? v : null;
    }
  }
}

/** Parse and check every key against the allowed set. Returns the tree or a sentence-case error. */
export function checkFormula(src: string, allowed: (key: string) => boolean): { ok: true; node: FormulaNode; keys: string[] } | { ok: false; error: string } {
  let node: FormulaNode;
  try { node = parseFormula(src); } catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
  const keys = Array.from(formulaKeys(node));
  if (keys.length === 0) return { ok: false, error: "Formula needs at least one stat" };
  const unknown = keys.filter((k) => !allowed(k));
  if (unknown.length) return { ok: false, error: `Unknown stat ${unknown.join(", ")}` };
  return { ok: true, node, keys };
}
