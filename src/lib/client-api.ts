"use client";

import { setAuthHint } from "@/lib/auth-hint";

/**
 * Liten fetch-hjälpare för klientkomponenter.
 * - Skickar JSON, kastar Error med svenskt felmeddelande vid fel.
 * - Vid 401 omdirigeras användaren till inloggningen.
 */
/** Fel ur API:t: meddelandet är serverns text, `code` en maskinläsbar nyckel när servern satt en. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string | null = null
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Koden ur ett fel som apiFetch kastat, annars null. */
export function apiErrorCode(e: unknown): string | null {
  return e instanceof ApiError ? e.code : null;
}

const SETTLE_TIMEOUT_MS = 3000;
let settling: Promise<void> | null = null;

/**
 * Servern svarade 401 fast telefonen ser inloggad ut. Bara /api/auth/session kan skriva om
 * cookien för en återkallad inloggning (lib/auth.ts), och först då tar middleware bort den.
 * Utan anropet står den kvar och varje sida får samma 401 igen. Samtidiga 401 delar ett anrop.
 *
 * ⛔ Hinten släcks bara när servern SVARAT att ingen är inloggad — ett nätfel säger ingenting.
 * Kastar aldrig och väntar högst 3 s: vägen till inloggningen får inte hänga på det.
 */
export function settleSignedOut(): Promise<void> {
  settling ??= (async () => {
    // AbortSignal.timeout saknas i äldre WebViews — därför egen timer.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SETTLE_TIMEOUT_MS);
    try {
      const res = await fetch("/api/auth/session", { credentials: "include", cache: "no-store", signal: ctrl.signal });
      if (!res.ok) return;
      const session = (await res.json()) as { user?: unknown } | null;
      if (!session?.user) setAuthHint(false);
    } catch {
      /* utan nät: nästa 401 försöker igen */
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    settling = null;
  });
  return settling;
}

export async function apiFetch<T = unknown>(
  url: string,
  init?: Omit<RequestInit, "body"> & { body?: unknown }
): Promise<T> {
  const { body, headers, ...rest } = init ?? {};
  const res = await fetch(url, {
    // iOS-WKWebView skickar inte alltid session-cookien på fetch utan detta →
    // skrivningar (PATCH/POST) tyst-failade med 401 i native-appen. Tvinga cookies.
    credentials: "include",
    ...rest,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  if (res.status === 401) {
    const from = window.location.pathname;
    await settleSignedOut();
    // ⛔ ALDRIG FRÅN INLOGGNINGEN TILL SIG SJÄLV. Rot-layoutens komponenter kör även där: ett 401
    // laddade om sidan, som fick samma 401 … och ingen hann skriva sitt lösenord.
    if (!/\/logga-in\/?$/.test(window.location.pathname)) {
      window.location.href = `/logga-in?callbackUrl=${encodeURIComponent(from)}`;
    }
    throw new Error("Du måste vara inloggad.");
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // tomt svar är ok
  }

  if (!res.ok) {
    const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
    const message =
      obj && typeof obj.error === "string" ? obj.error : "Något gick fel. Försök igen.";
    const code = obj && typeof obj.code === "string" ? obj.code : null;
    throw new ApiError(message, res.status, code);
  }

  return data as T;
}
