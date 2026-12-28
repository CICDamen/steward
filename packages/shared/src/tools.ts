/** Icon keys the web app maps to its own SVG components. */
export type ToolIcon = "calendar" | "mail" | "chat" | "tool";

export interface ToolMeta {
  label: string;
  icon: ToolIcon;
  /** Noun for the compact tool record, e.g. "Calendar checked". */
  noun: string;
}

/** Display metadata for gateway tools, keyed by unprefixed tool name. */
export const TOOLS: Readonly<Record<string, ToolMeta>> = {
  calendar_events: { label: "Checking calendar", icon: "calendar", noun: "Calendar" },
  gmail_recent_important: { label: "Checking mail", icon: "mail", noun: "Mail" },
  chat_recent_mentions: { label: "Checking chat", icon: "chat", noun: "Chat" },
};

/** Metadata for a tool, with a generic fallback for tools the app does not know. */
export function toolMeta(name: string): ToolMeta {
  return Object.hasOwn(TOOLS, name) ? TOOLS[name]! : { label: `Using ${name}`, icon: "tool", noun: name };
}
