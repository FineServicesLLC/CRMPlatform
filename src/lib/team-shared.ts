/**
 * Team facts that screens in the browser also need. Kept apart from team.ts,
 * which holds server-only code.
 */

export const ROLES = {
  admin: { label: "Admin", detail: "Everything, including settings, connections and the team." },
  user: { label: "Team member", detail: "Leads, customers, jobs and messages. Cannot change settings or the team." },
} as const;
export type Role = keyof typeof ROLES;

/** How long an invite link works. */
export const INVITE_DAYS = 7;
