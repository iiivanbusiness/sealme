import { initialsOf } from "@/components/contract/paper-utils";

// Avatar circles in the shell and on the Dashboard: initials on a colour
// that stays the same for the same person or company, so "Acme" is always
// the same violet in the menu, the tables and the cards. White initials
// read on every colour here in both themes.
export const AVATAR_COLORS = ["#6A4CF5", "#C2367A", "#0F7F73", "#B44F14", "#2F64D6", "#5E587A"] as const;

// Stable for a given seed (a user id, lead id or company name).
export function avatarColor(seed: string): string {
  let h = 0;
  for (const ch of seed.trim().toLowerCase()) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export type Avatar = { initials: string; color: string };

export function avatarOf(name: string, seed: string = name): Avatar {
  return { initials: initialsOf(name), color: avatarColor(seed) };
}
