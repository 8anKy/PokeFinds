/**
 * EN TRASIG RAD FÅR INTE STOPPA HELA SVEPET (2026-12-24).
 *
 * En eBay-annons på 52 miljoner kr rymdes inte i priskolumnen: skrivningen kastade, `mapPool` avbröts
 * och tusentals kort efter den blev utan pris — två nätter i rad, på samma annons. Nu hoppas raden,
 * men bara när databasen bevisligen svarar, och svepet blir ändå rött om det är fler än enstaka.
 */
export class RowSkipper {
  count = 0;

  /** `probe` = en billig skrivning/läsning. Kastar den är det databasen som är nere, inte raden. */
  constructor(private readonly tag: string) {}

  async skip(label: string, err: unknown, probe: () => Promise<unknown>): Promise<void> {
    await probe();
    this.count++;
    // Prismas fel är flerradiga med hela anropet först — orsaken står på sista raden.
    const lines = (err instanceof Error ? err.message : String(err)).trim().split("\n");
    console.error(`[${this.tag}] hoppar över ${label}: ${lines[lines.length - 1].trim().slice(0, 300)}`);
  }

  /** Efter svepet: varna för enstaka, kasta när det är ett mönster (> 20 och > 2 % av raderna). */
  finish(total: number): void {
    if (this.count === 0) return;
    const msg = `[${this.tag}] ${this.count} av ${total} rader gick inte att skriva.`;
    if (this.count > 20 && this.count > total * 0.02) throw new Error(msg);
    console.warn(`::warning::${msg}`);
  }
}
