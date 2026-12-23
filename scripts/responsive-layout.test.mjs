import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, responsive, script] = await Promise.all([
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../responsive-compatibility.css", import.meta.url), "utf8"),
  readFile(new URL("../script.js", import.meta.url), "utf8"),
]);

test("storefront includes viewport metadata and responsive compatibility layer", () => {
  assert.match(html, /name="viewport"[^>]*width=device-width/);
  assert.match(html, /responsive-compatibility\.css/);
  assert.match(responsive, /max-width: 760px/);
  assert.match(responsive, /max-width: 380px/);
  assert.match(responsive, /min-width: 761px\) and \(max-width: 1180px/);
  assert.match(responsive, /env\(safe-area-inset-bottom\)/);
});

test("mobile hero heading is allowed to wrap instead of forcing horizontal overflow", () => {
  assert.match(responsive, /\.hero-copy h1 \{ white-space: normal !important/);
});

test("KOKO installment pricing is not advertised before merchant activation", () => {
  assert.match(script, /KOKO payments coming soon/);
  assert.doesNotMatch(script, /Pay in 3 Interest-Free Installments with KOKO - 3 x/);
  assert.match(html, /KOKO checkout is not active yet/);
});
