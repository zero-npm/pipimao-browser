import type { ReactNode } from "react";
export type IconName =
  | "search"
  | "arrow"
  | "back"
  | "forward"
  | "reload"
  | "close"
  | "home"
  | "globe"
  | "lock"
  | "compass"
  | "script"
  | "windows"
  | "user"
  | "chevron"
  | "clock"
  | "bookmark"
  | "settings"
  | "shield"
  | "info"
  | "plus"
  | "warning"
  | "sparkles"
  | "menu"
  | "download"
  | "play"
  | "cursor"
  | "folder"
  | "save"
  | "trash"
  | "clear"
  | "pause"
  | "stop";
// File and run controls use distinct shapes with accessible labels on the buttons.
const paths: Record<IconName, ReactNode> = {
  folder: <path d="M3 7V5h6l2 2h10v13H3V7Zm0 3h18" />,
  save: (
    <>
      <path d="M4 3h13l4 4v14H3V3h1ZM7 3v6h10V3M7 21v-8h10v8" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
    </>
  ),
  clear: (
    <>
      <path d="m3 14 10-11 8 8-9 10H8l-5-4v-3Zm5-5 8 8M12 21h10" />
    </>
  ),
  pause: (
    <>
      <path d="M8 5v14M16 5v14" strokeWidth="3" />
    </>
  ),
  stop: <rect x="5" y="5" width="14" height="14" rx="2" />,
  cursor: <path d="m5 3 14 10-7 1-3 7L5 3Zm8 12 5 6" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  download: (
    <>
      <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />
    </>
  ),
  play: <path d="m8 4 13 8-13 8V4Z" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  arrow: (
    <>
      <path d="M4 12h15M13 6l6 6-6 6" />
    </>
  ),
  back: <path d="m14 6-6 6 6 6" />,
  forward: <path d="m10 6 6 6-6 6" />,
  reload: (
    <>
      <path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6" />
    </>
  ),
  close: <path d="m6 6 12 12M6 18 18 6" />,
  home: (
    <>
      <path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <ellipse cx="12" cy="12" rx="4" ry="9" />
      <path d="M3 12h18" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="3" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m16 8-2.5 5.5L8 16l2.5-5.5L16 8Z" />
    </>
  ),
  script: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="4" />
      <path d="m8 9 3 3-3 3M13 15h3" />
    </>
  ),
  windows: (
    <>
      <rect x="7" y="7" width="14" height="14" rx="3" />
      <path d="M16 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21v-2a7 7 0 0 1 7-7h2a7 7 0 0 1 7 7v2" />
    </>
  ),
  chevron: <path d="m9 6 6 6-6 6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  bookmark: <path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4Z" />,
  settings: (
    <>
      <path d="m9 3-1 3-3 1-2 3 2 2v3l2 3 3-1 2 3 3-1 1-3 3-1 2-3-2-2V7l-2-2-3 1-2-3H9Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  shield: (
    <>
      <path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7h.01" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  warning: (
    <>
      <path d="m12 3 10 18H2L12 3Z" />
      <path d="M12 9v5M12 17h.01" />
    </>
  ),
  sparkles: (
    <>
      <path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3ZM20 2v4M18 4h4" />
    </>
  ),
};
export function Icon({
  name,
  size = 22,
  className = "",
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
export function Cat({ size = 64 }: { size?: number }) {
  return <img src="./pipimao.svg" alt="" width={size} height={size} />;
}
