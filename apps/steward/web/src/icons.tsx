// Stroke icons drawn for steward on a 24-unit grid. They inherit colour from `currentColor`
// and are decorative: the control or text next to each icon carries the accessible name.
import { type ReactNode, useId } from "react";
import type { ToolIcon } from "./types.js";

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

/** The colour a feature wears wherever its icon appears: calendar blue, mail red, chat green and so on. */
export type Tone = "blue" | "red" | "green" | "amber" | "violet" | "orange" | "gray";

/** steward's logo: a check held between two rails on the brand gradient. Same shapes as scripts/icons.mjs. */
export function BrandMark() {
  const id = useId();
  return (
    <svg className="brand-mark" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2563eb" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="23" fill={`url(#${id})`} />
      <path d="M25 29V71M75 29V71M39 51L47 59L61 43" fill="none" stroke="#fff" strokeWidth={7.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export const MenuIcon = () => (
  <Svg>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Svg>
);
export const SidebarIcon = () => (
  <Svg>
    <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
    <path d="M9 4.5v15" />
  </Svg>
);
export const ChevronIcon = () => (
  <Svg>
    <path d="M9 6l6 6-6 6" />
  </Svg>
);
export const ChevronDownIcon = () => (
  <Svg>
    <path d="M6 9l6 6 6-6" />
  </Svg>
);
export const MoreIcon = () => (
  <Svg>
    <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={3} />
  </Svg>
);
export const PlusIcon = () => (
  <Svg>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);
export const CloseIcon = () => (
  <Svg>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);
export const SendIcon = () => (
  <Svg>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Svg>
);
export const CalendarIcon = () => (
  <Svg>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </Svg>
);
export const MailIcon = () => (
  <Svg>
    <rect x="3" y="5" width="18" height="14" rx="2.5" />
    <path d="M3.5 7l8.5 6 8.5-6" />
  </Svg>
);
export const ChatIcon = () => (
  <Svg>
    <path d="M20 12a7.5 7.5 0 0 1-11 6.6L4 20l1.4-4.6A7.5 7.5 0 1 1 20 12z" />
  </Svg>
);
export const WrenchIcon = () => (
  <Svg>
    <path d="M14.7 6.3a4 4 0 0 0 5 5L21 13a6 6 0 0 1-7.6 1.2l-6.2 6.2a2 2 0 0 1-2.8-2.8l6.2-6.2A6 6 0 0 1 11.8 3.8l1.7-1.3z" />
  </Svg>
);
export const SkipIcon = () => (
  <Svg>
    <path d="M6 5.5l9 6.5-9 6.5z" />
    <path d="M18 5.5v13" />
  </Svg>
);
/** A clock turned back: earlier runs. */
export const HistoryIcon = () => (
  <Svg>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
    <path d="M3.5 4v4h4" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
);
export const CheckIcon = () => (
  <Svg>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Svg>
);
export const TasksIcon = () => (
  <Svg>
    <path d="M3.5 6.5l1.5 1.5 3-3M3.5 16.5l1.5 1.5 3-3M12 7h8.5M12 17h8.5" />
  </Svg>
);
export const AlertIcon = () => (
  <Svg>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5v5.5M12 16.5h.01" />
  </Svg>
);
export const InfoIcon = () => (
  <Svg>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5.5M12 7.5h.01" />
  </Svg>
);
export const SunIcon = () => (
  <Svg>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Svg>
);
export const MoonIcon = () => (
  <Svg>
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
  </Svg>
);
export const ConflictIcon = () => (
  <Svg>
    <rect x="3" y="4" width="11" height="9" rx="2" />
    <rect x="10" y="11" width="11" height="9" rx="2" />
  </Svg>
);
export const SettingsIcon = () => (
  <Svg>
    <path d="M18.9 10L21.4 10.4L21.4 13.6L18.9 14L18.3 15.5L19.8 17.4L17.4 19.8L15.5 18.3L14 18.9L13.6 21.4L10.4 21.4L10 18.9L8.5 18.3L6.6 19.8L4.2 17.4L5.7 15.5L5.1 14L2.6 13.6L2.6 10.4L5.1 10L5.7 8.5L4.2 6.6L6.6 4.2L8.5 5.7L10 5.1L10.4 2.6L13.6 2.6L14 5.1L15.5 5.7L17.4 4.2L19.8 6.6L18.3 8.5Z" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
);
export const BriefIcon = () => (
  <Svg>
    <path d="M6 3.5h9l3.5 3.5v13.5H6z" />
    <path d="M14.5 3.5V7.5H18.5M9 12h6M9 16h6" />
  </Svg>
);
export const ActivityIcon = () => (
  <Svg>
    <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
  </Svg>
);

const TOOL_ICONS: Record<ToolIcon, () => ReactNode> = {
  calendar: CalendarIcon,
  mail: MailIcon,
  chat: ChatIcon,
  tool: WrenchIcon,
};

/** The icon for a tool icon key sent by the server; unknown keys get the generic tool icon. */
export function ToolGlyph({ icon }: { icon: string }) {
  const C = TOOL_ICONS[icon as ToolIcon] ?? WrenchIcon;
  return <C />;
}
