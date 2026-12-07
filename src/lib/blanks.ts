export type BlankValues = {
  first_name?: string | null;
  last_name?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
};

/** Fills {{contact.first_name}} style blanks. Unknown blanks are left empty. */
export function fillBlanks(template: string, contact: BlankValues): string {
  const values: Record<string, string> = {
    "contact.first_name": contact.first_name ?? "",
    "contact.last_name": contact.last_name ?? "",
    "contact.name": contact.name ?? "",
    "contact.email": contact.email ?? "",
    "contact.phone": contact.phone ?? "",
  };
  return template.replace(/\{\{\s*([a-z_.]+)\s*\}\}/gi, (_, key: string) => values[key.toLowerCase()] ?? "").trim();
}
