/** `messages/<språk>.json?client` — se src/i18n/client-messages-loader.cjs. */
declare module "*.json?client" {
  const messages: Record<string, Record<string, unknown>>;
  export default messages;
}
