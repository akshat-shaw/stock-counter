/* Shop Ledger Suite — Phone Counting App
 * Safe arithmetic evaluator matching Closing Stock rules:
 * supports +, -, *, /, parentheses, whole numbers >= 0.
 */
(function (global) {
  "use strict";

  function normalizeExprText(raw) {
    return String(raw == null ? "" : raw)
      .replace(/\u00d7/g, "*")
      .replace(/\u00f7/g, "/")
      .replace(/\u2212/g, "-")
      .replace(/,/g, "")
      .trim();
  }

  function tokenize(expr) {
    const tokens = [];
    let i = 0;
    const len = expr.length;
    while (i < len) {
      const ch = expr[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if ((ch >= "0" && ch <= "9") || ch === ".") {
        let numStr = "";
        let dotCount = 0;
        while (i < len && ((expr[i] >= "0" && expr[i] <= "9") || expr[i] === ".")) {
          if (expr[i] === ".") dotCount++;
          if (dotCount > 1) return { ok: false, error: "Invalid number" };
          numStr += expr[i++];
        }
        const n = Number(numStr);
        if (!Number.isFinite(n)) return { ok: false, error: "Invalid number" };
        tokens.push({ type: "num", val: n });
        continue;
      }
      if ("+-*/()".includes(ch)) {
        tokens.push({ type: "op", val: ch });
        i++;
        continue;
      }
      return { ok: false, error: "Invalid character" };
    }
    return { ok: true, tokens };
  }

  function insertImplicitMultiplication(tokens) {
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const prev = out[out.length - 1];
      const cur = tokens[i];
      if (prev) {
        const prevIsVal = prev.type === "num" || (prev.type === "op" && prev.val === ")");
        const curStartsGroup = cur.type === "op" && cur.val === "(";
        const prevIsClose = prev.type === "op" && prev.val === ")";
        const curIsNum = cur.type === "num";
        if ((prevIsVal && curStartsGroup) || (prevIsClose && curIsNum)) {
          out.push({ type: "op", val: "*" });
        }
      }
      out.push(cur);
    }
    return out;
  }

  function evaluateExpression(raw) {
    const expr = normalizeExprText(raw);
    if (!expr) return { ok: false, empty: true, value: null };

    const tokRes = tokenize(expr);
    if (!tokRes.ok) return { ok: false, empty: false, value: null, error: tokRes.error };

    const tokens = insertImplicitMultiplication(tokRes.tokens);
    let pos = 0;
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];

    function parseExpr() {
      let left = parseTerm();
      while (peek() && peek().type === "op" && (peek().val === "+" || peek().val === "-")) {
        const op = next().val;
        const right = parseTerm();
        left = op === "+" ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parseUnary();
      while (peek() && peek().type === "op" && (peek().val === "*" || peek().val === "/")) {
        const op = next().val;
        const right = parseUnary();
        if (op === "/") {
          if (right === 0) throw new Error("Division by zero");
          left = left / right;
        } else {
          left = left * right;
        }
      }
      return left;
    }

    function parseUnary() {
      if (peek() && peek().type === "op" && (peek().val === "+" || peek().val === "-")) {
        const op = next().val;
        const val = parseUnary();
        return op === "-" ? -val : val;
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const tok = next();
      if (!tok) throw new Error("Incomplete expression");
      if (tok.type === "num") return tok.val;
      if (tok.type === "op" && tok.val === "(") {
        const val = parseExpr();
        const close = next();
        if (!close || close.type !== "op" || close.val !== ")") {
          throw new Error("Missing ')'");
        }
        return val;
      }
      throw new Error("Invalid expression");
    }

    try {
      const val = parseExpr();
      if (pos < tokens.length) return { ok: false, empty: false, value: null, error: "Invalid expression" };
      if (!Number.isFinite(val)) return { ok: false, empty: false, value: null, error: "Invalid result" };
      const cleaned = Math.abs(val) < 1e-12 ? 0 : Number(val.toPrecision(12));
      return { ok: true, empty: false, value: cleaned };
    } catch (err) {
      return { ok: false, empty: false, value: null, error: err && err.message ? err.message : "Invalid expression" };
    }
  }

  function normalizeEntries(entries) {
    if (!Array.isArray(entries)) return [];
    const out = [];
    for (const e of entries) {
      const t = String(e == null ? "" : e).trim();
      if (t) out.push(t);
    }
    return out;
  }

  function evaluateEntries(entries) {
    const clean = normalizeEntries(entries);
    if (clean.length === 0) {
      return { counted: false, ok: true, total: null, expr: "" };
    }
    const expr = clean.join("+");
    const res = evaluateExpression(expr);
    if (!res.ok) {
      return { counted: true, ok: false, total: null, expr, error: res.error };
    }
    return { counted: true, ok: true, total: res.value, expr };
  }

  function isWholeNonNegative(val) {
    return typeof val === "number" && Number.isFinite(val) && val >= 0 && Math.abs(val - Math.round(val)) < 1e-9;
  }

  global.CountingCalc = {
    normalizeExprText,
    evaluateExpression,
    normalizeEntries,
    evaluateEntries,
    isWholeNonNegative
  };
})(window);
