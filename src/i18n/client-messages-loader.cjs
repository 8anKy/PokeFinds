/**
 * Webpack-loader för `messages/<språk>.json?client` (components/intl/): tar bort de namnrymder som bara
 * servern läser (villkor, policy, API-fel …), ~30 % av filen. Servern läser hela filen i i18n/request.ts.
 * Listan vaktas av tests/unit/client-messages.test.ts.
 */
"use strict";
const SERVER_ONLY = require("./server-only-namespaces.json");

module.exports = function clientMessages(source) {
  this.addDependency(require.resolve("./server-only-namespaces.json"));
  const messages = JSON.parse(source);
  for (const ns of SERVER_ONLY) delete messages[ns];
  return JSON.stringify(messages);
};
