// Shapes returned by the steward API (mirrors src/server).
export type Role = "user" | "assistant" | "brief" | "error";
export interface Thread {
  id: string;
  kind: "chat" | "brief";
  title: string;
  updatedAt: number;
}
export interface Message {
  id: number;
  threadId: string;
  role: Role;
  content: string;
  createdAt: number;
}
export interface BriefEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  conflict: boolean;
  declined: boolean;
  free: boolean;
}
export interface Brief {
  date: string;
  timezone: string;
  generatedAt: string;
  events: BriefEvent[];
  conflicts: { a: string; b: string; aTitle: string; bTitle: string }[];
  firstFreeBlock: { start: string; end: string; minutes: number } | null;
  mail: { sender: string; gist: string }[];
  chat: { sender: string; space: string; gist: string }[];
  suggestion: string;
  sourceErrors: ("calendar" | "mail" | "chat")[];
}
export interface ConflictPair {
  pairKey: string;
  a: { id: string; title: string; start: string; end: string };
  b: { id: string; title: string; start: string; end: string };
}
export interface Device {
  id: string;
  service: string;
  createdAt: string;
}
