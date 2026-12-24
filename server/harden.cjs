/**
 * FÖRLADDAS FÖRE `next start` (Dockerfile CMD, `node -r`). Stänger två vägar in i Nexts egen HTTP-server
 * som appen aldrig använder men som har publicerade hål i Next 14 (serien får inga rättningar längre):
 *
 *  1. WEBSOCKET-UPPGRADERINGAR (GHSA-c4j6-fc7j-m34r): `next start` skickade en uppgradering med full adress
 *     i förfrågningsraden vidare till valfri värd — även tjänster på Railways privata nät. Chatten går på
 *     SSE och ingenting annat i appen använder WebSocket, så varje uppgradering stängs direkt.
 *  2. FÖRFRÅGNINGAR MED FULL ADRESS ("GET http://annan-värd/ …"): bara en proxy ska få sådana. ⇒ 400.
 *
 * ⛔ Ta inte bort filen vid en uppgradering av Next utan att först kontrollera att hålen är lagade där.
 */
"use strict";

const http = require("node:http");

const emit = http.Server.prototype.emit;

http.Server.prototype.emit = function hardenedEmit(event, ...args) {
  if (event === "upgrade") {
    const socket = args[1];
    if (socket) socket.destroy();
    return true;
  }
  if (event === "request") {
    const [req, res] = args;
    if (req && res && typeof req.url === "string" && !req.url.startsWith("/")) {
      res.statusCode = 400;
      res.setHeader("connection", "close");
      res.end("Bad Request");
      return true;
    }
  }
  return emit.call(this, event, ...args);
};
