import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [script, html, styles] = await Promise.all([
  readFile(new URL("../script.js", import.meta.url), "utf8"),
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../brand-premium.css", import.meta.url), "utf8"),
]);

test("login dialog never opens automatically during storefront initialization", () => {
  assert.doesNotMatch(script, /maybeOpenLoginPrompt/);
  assert.match(script, /Login is opt-in: never interrupt browsing/);
  assert.match(script, /loginButton\?\.addEventListener\("click"/);
});

test("account access remains available through an explicit customer action", () => {
  assert.match(html, /data-open-login/);
  assert.match(html, /data-login-dialog/);
});

test("homepage beauty edits use relevant product photography with restrained responsive motion", () => {
  assert.match(html, /assets\/products\/axis-y-complete-no-stress-physical-sunscreen\.jpg/);
  assert.match(html, /assets\/products\/hode-lip-tint-salty-tan-soft-mauve\.jpg/);
  assert.match(html, /assets\/products\/fino-premium-touch-penetrating-serum-hair-mask-hair-treatment-230g\.jpg/);
  assert.match(styles, /editorial-beauty-grid/);
  assert.match(styles, /prefers-reduced-motion:reduce/);
});
