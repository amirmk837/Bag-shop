import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const checkout = fs.readFileSync("front-end/src/pages/Checkout.jsx", "utf8");

test("bank-transfer account availability is not coupled to review-hours settings", () => {
  const accountStart = checkout.indexOf("getBankTransferAccounts()", checkout.indexOf("const initializeCheckout"));
  const settingsStart = checkout.indexOf("getBankTransferSettings()", accountStart);

  assert.notEqual(accountStart, -1, "Checkout must load active bank-transfer accounts.");
  assert.notEqual(settingsStart, -1, "Checkout must load bank-transfer review settings.");
  assert.ok(settingsStart > accountStart, "Account loading must be initiated independently before review settings.");

  const accountLoader = checkout.slice(accountStart, settingsStart);
  assert.doesNotMatch(accountLoader, /Promise\.all\s*\(/);
  assert.match(accountLoader, /\.finally\s*\(\s*\(\)\s*=>\s*\{/);
  assert.match(accountLoader, /setBankAccounts\(accounts\)/);
  assert.match(accountLoader, /setBankAccountsLoading\(false\)/);

  const settingsLoader = checkout.slice(settingsStart, checkout.indexOf("\n\n      if (!cartInitialized", settingsStart));
  assert.match(settingsLoader, /\.catch\s*\(/);
  assert.match(settingsLoader, /setReviewHoursText/);
  assert.doesNotMatch(settingsLoader, /setBankAccounts\s*\(/);
});
