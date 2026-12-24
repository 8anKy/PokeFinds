import { AuthError, auth, requireEntitledUser } from "@/lib/auth";
import { clientIp } from "@/lib/client-ip";
import { ServiceError } from "@/lib/errors";
import { readDeviceId } from "@/lib/guest-device";
import { overIpLimit } from "@/lib/public-limit";

/**
 * VEM skannar? Inloggad användare (med ev. känd enhet) eller en GÄST-enhet.
 * Skannerns routes tog förut `requireEntitledUser()` rakt av; gästskanningen
 * (2026-08-29) lägger en enhetsidentitet bredvid, aldrig i stället för, den.
 *
 * ⛔ Gäst BARA när det inte finns någon session. En inloggad användare med
 * enhets-header är en användare — enheten följer bara med så kvoten kan slås
 * ihop (max av konto och enhet) och enheten länkas till kontot.
 */
export type ScanActor =
  | { kind: "user"; user: Awaited<ReturnType<typeof requireEntitledUser>>; deviceId: string | null; ip: string }
  | { kind: "guest"; deviceId: string; ip: string };

export async function resolveScanActor(req: Request): Promise<ScanActor> {
  const deviceId = readDeviceId(req.headers);
  const ip = clientIp(req);
  const session = await auth();
  if (session?.user) {
    const user = await requireEntitledUser();
    return { kind: "user", user, deviceId, ip };
  }
  if (deviceId) return { kind: "guest", deviceId, ip };
  throw new AuthError(401, "Du måste vara inloggad.");
}

/**
 * VEM pollar? Samma identitet som `resolveScanActor`, UTAN databasläsningen.
 *
 * Live-pollen (/api/scanner/identify-art) går flera gånger i sekunden och behöver bara en nyckel
 * att hastighetsbegränsa på — den rör varken kvot eller Pro. `requireEntitledUser` läser planen
 * färsk ur databasen: mätt i [scan-timing] 11–25 ms i vanliga fall men 0,4–1,5 s när poolen är
 * upptagen, och det lades på VARJE poll. Sessionen (JWT) räcker här.
 * ⛔ Bara för pollen. Allt som räknar kvot eller grindar Pro använder `resolveScanActor`.
 */
export async function resolveScanActorKey(req: Request): Promise<string> {
  const session = await auth();
  if (session?.user?.id) return `u:${session.user.id}`;
  const deviceId = readDeviceId(req.headers);
  if (deviceId) return `d:${deviceId}`;
  throw new AuthError(401, "Du måste vara inloggad.");
}

/** Nyckel för rate-limit: per konto eller per enhet. */
export function actorKey(actor: ScanActor): string {
  return actor.kind === "user" ? `u:${actor.user.id}` : `d:${actor.deviceId}`;
}

/**
 * IP-tak för GÄSTER, utöver taket per enhet. Enhets-id:t är klientens egen uppgift: ett nytt påhittat id
 * per anrop gav en ny räknare varje gång, och taket per enhet betydde ingenting. Inloggade (`u:`) räknas
 * per konto och berörs inte.
 * ⛔ Håll talen höga: många telefoner delar adress, och skannern läser ett 429 från /identify som "kvoten
 * slut" och öppnar betalväggen.
 */
export async function guestIpLimit(req: Request, key: string, name: string, perMinute: number): Promise<void> {
  if (!key.startsWith("d:")) return;
  if (await overIpLimit(req, name, perMinute)) {
    throw new ServiceError(429, "För många skanningar på kort tid. Vänta en stund.");
  }
}
