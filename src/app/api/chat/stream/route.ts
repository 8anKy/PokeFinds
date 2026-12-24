import { loginIsValid, requireUser } from "@/lib/auth";
import { communityV2Request } from "@/lib/community-v2-server";
import {
  MAX_STREAMS_PER_USER,
  MAX_STREAMS_TOTAL,
  SSE_HEARTBEAT,
  SSE_HEARTBEAT_MS,
  connectionCount,
  connectionCountFor,
  encodeSse,
  subscribe,
} from "@/lib/chat-hub";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Hur länge en prövad inloggning gäller i en öppen ström. Prövades den bara vid öppningen hade en
 * ström som stod öppen när lösenordet återställdes fått varje nytt meddelande tills processen
 * startar om. När tiden gått prövas den mot databasen innan nästa meddelande skrivs.
 *
 * ⛔ Stäng inte en GILTIG ström här: hinner personen skriva själv innan EventSource återanslutit
 *    hämtar klienten bara det som är nyare, och meddelandet syns inte förrän sidan laddas om.
 * ⛔ INGEN TIMER. Vid ett meddelande är databasen redan vaken; en koll på klocka hade väckt Neon
 *    varje halvtimme för varje flik som bara står öppen.
 */
const LOGIN_CHECK_TTL_MS = 30 * 60 * 1000;

/**
 * Meddelandeströmmen (SSE). En öppen ström per monterad meddelandevy; navet
 * (lib/chat-hub.ts) skriver händelser rakt in här. ⛔ Ingen databas så länge inget
 * händer — strömmen kostar noll Neon-tid hur länge den än står öppen.
 *
 * Svaren är RÅA `Response`-objekt, inte JSON: EventSource kan inte läsa en
 * felkropp och följer inte omdirigeringar meningsfullt, så statuskoden räcker.
 * Allt utom 200 får den att sluta försöka (401/404, 429/503 när taken är nådda).
 */
export async function GET(req: Request) {
  let user: Awaited<ReturnType<typeof requireUser>>;
  try {
    user = await requireUser();
  } catch {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!(await communityV2Request(user.role))) return new Response("Not found", { status: 404 });
  // ⛔ Inget `await` mellan kollen och strömmen nedan — `start` registrerar i samma tick,
  // så parallella anrop kan inte passera taket tillsammans.
  if (connectionCountFor(user.id) >= MAX_STREAMS_PER_USER) return new Response("Too many streams", { status: 429 });
  if (connectionCount() >= MAX_STREAMS_TOTAL) return new Response("Busy", { status: 503 });

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // Skriv säkert: när klienten försvunnit kastar enqueue på en stängd
      // ström, och det felet får aldrig nå navet (som då hade tappat de andra
      // lyssnarna i samma publicering).
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      const cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe?.();
        unsubscribe = null;
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
        try {
          controller.close();
        } catch {
          // redan stängd
        }
      };

      write(": connected\n\n");
      let checkedAt = Date.now();
      unsubscribe = subscribe(user.id, (event) => {
        if (event.type !== "message" || Date.now() - checkedAt <= LOGIN_CHECK_TTL_MS) return write(encodeSse(event));
        loginIsValid(user).then(
          (valid) => {
            if (!valid) return cleanup();
            checkedAt = Date.now();
            write(encodeSse(event));
          },
          // Ett databasfel säger ingenting om inloggningen (samma regel som i lib/auth.ts).
          () => write(encodeSse(event))
        );
      });
      heartbeat = setInterval(() => write(SSE_HEARTBEAT), SSE_HEARTBEAT_MS);
      req.signal.addEventListener("abort", cleanup, { once: true });
      // Redan avbruten ⇒ händelsen kommer aldrig, och strömmen hade ätit av taket för alltid.
      if (req.signal.aborted) cleanup();
    },
    cancel() {
      closed = true;
      unsubscribe?.();
      unsubscribe = null;
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
