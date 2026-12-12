/**
 * Notification categories and channels (same as the Django backend). Essential categories
 * (security, account, moderation, billing, support) always keep in-app and email.
 */
export const CHANNELS = ["in_app", "email", "sms", "push"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CATEGORIES: { code: string; label: string; essential: boolean; prefixes: string[] }[] = [
  { code: "security", label: "Security", essential: true, prefixes: ["security"] },
  { code: "account", label: "Account", essential: true, prefixes: ["account", "welcome"] },
  { code: "moderation", label: "Safety and reports", essential: true, prefixes: ["moderation", "report"] },
  { code: "billing", label: "Payments and subscription", essential: true, prefixes: ["payment", "subscription"] },
  { code: "support", label: "Support", essential: true, prefixes: ["support"] },
  { code: "profile", label: "Profile and verification", essential: false, prefixes: ["profile", "verification"] },
  { code: "interests", label: "Interests and matches", essential: false, prefixes: ["interest", "photo_request", "saved_search"] },
  { code: "messages", label: "Messages", essential: false, prefixes: ["message"] },
  { code: "family", label: "Family members", essential: false, prefixes: ["guardian"] },
  { code: "brokers", label: "Marriage brokers", essential: false, prefixes: ["broker"] },
  { code: "announcements", label: "Announcements", essential: false, prefixes: ["announcement"] },
];

export const ESSENTIAL_CHANNELS: Channel[] = ["in_app", "email"];
export const DEFAULT_CHANNELS: Record<Channel, boolean> = { in_app: true, email: true, sms: false, push: true };

export function categoryOf(type: string): string {
  for (const category of CATEGORIES) {
    if (category.prefixes.some((prefix) => type === prefix || type.startsWith(`${prefix}.`))) return category.code;
  }
  return "account";
}

export const isEssential = (category: string) => Boolean(CATEGORIES.find((c) => c.code === category)?.essential);
export const isLocked = (category: string, channel: Channel) => isEssential(category) && ESSENTIAL_CHANNELS.includes(channel);
