// The shell's icons, from the approved violet prototype: every path is on a
// 20x20 box, drawn with a round-capped stroke. Server-safe (no hooks), so the
// rail, the dock, the top bar and the tab bar all share one set.
export const I = {
  grid: "M4.2 3h4.6c.7 0 1.2.5 1.2 1.2v4.6c0 .7-.5 1.2-1.2 1.2H4.2C3.5 10 3 9.5 3 8.8V4.2C3 3.5 3.5 3 4.2 3zM12.2 3h3.6c.7 0 1.2.5 1.2 1.2v1.8c0 .7-.5 1.2-1.2 1.2h-3.6c-.7 0-1.2-.5-1.2-1.2V4.2c0-.7.5-1.2 1.2-1.2zM12.2 9.4h3.6c.7 0 1.2.5 1.2 1.2v5.2c0 .7-.5 1.2-1.2 1.2h-3.6c-.7 0-1.2-.5-1.2-1.2v-5.2c0-.7.5-1.2 1.2-1.2zM4.2 12h4.6c.7 0 1.2.5 1.2 1.2v2.6c0 .7-.5 1.2-1.2 1.2H4.2c-.7 0-1.2-.5-1.2-1.2v-2.6c0-.7.5-1.2 1.2-1.2z",
  users: "M8 3.9a2.7 2.7 0 1 1 0 5.4a2.7 2.7 0 1 1 0-5.4zM3 16.2c.5-3 2.6-4.6 5-4.6c1.2 0 2.3.4 3.1 1.1M14.6 11.2v6M11.6 14.2h6",
  calendar: "M4.6 4.5h10.8c.9 0 1.6.7 1.6 1.6v8.8c0 .9-.7 1.6-1.6 1.6H4.6c-.9 0-1.6-.7-1.6-1.6V6.1c0-.9.7-1.6 1.6-1.6zM3 8.5h14M7 2.5v3M13 2.5v3",
  doc: "M5.9 2.5h8.2c.8 0 1.4.6 1.4 1.4v12.2c0 .8-.6 1.4-1.4 1.4H5.9c-.8 0-1.4-.6-1.4-1.4V3.9c0-.8.6-1.4 1.4-1.4zM7.5 7h5M7.5 10h5M7.5 13h3",
  bars: "M4 16V9M10 16V4M16 16v-6.5M2.5 16h15",
  team: "M10 3.8a2.4 2.4 0 1 1 0 4.8a2.4 2.4 0 1 1 0-4.8zM4.6 6.6a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 1 1 0-3.6zM15.4 6.6a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 1 1 0-3.6zM5.6 16.4c.4-2.7 2.2-4.2 4.4-4.2s4 1.5 4.4 4.2M1.8 15.2c.3-1.8 1.4-2.8 2.8-2.8M18.2 15.2c-.3-1.8-1.4-2.8-2.8-2.8",
  bell: "M10 2.8c-2.5 0-4.6 2.1-4.6 4.6v2.8L4 13.2h12l-1.4-3V7.4c0-2.5-2.1-4.6-4.6-4.6zM8.2 15.8c.3.8 1 1.3 1.8 1.3s1.5-.5 1.8-1.3",
  plus: "M10 4.5v11M4.5 10h11",
  sliders: "M10 4.4a1.6 1.6 0 1 1 0 3.2a1.6 1.6 0 1 1 0-3.2zM10 12.4a1.6 1.6 0 1 1 0 3.2a1.6 1.6 0 1 1 0-3.2zM4 6h4.4M11.6 6H16M4 14h4.4M11.6 14H16",
  gear: "M10 7.3a2.7 2.7 0 1 1 0 5.4a2.7 2.7 0 1 1 0-5.4zM10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M4.7 15.3l1.6-1.6M13.7 6.3l1.6-1.6",
  logout: "M8 3.5H5.2c-.9 0-1.7.8-1.7 1.7v9.6c0 .9.8 1.7 1.7 1.7H8M12.5 6.5L16 10l-3.5 3.5M16 10H7.5",
  chat: "M3 5.5c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2v6.2c0 1.1-.9 2-2 2H9.4L5.5 17v-3.3H5c-1.1 0-2-.9-2-2V5.5zM7.2 8.6h.01M10.2 8.6h.01M13.2 8.6h.01",
  search: "M9 3.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 1 1 0-11zM13.2 13.2l3.3 3.3",
  chevDown: "M6 8l4 4l4-4",
  chevRight: "M8 6l4 4l-4 4",
  chevsLeft: "M10.5 6l-4 4l4 4M15 6l-4 4l4 4",
  chevsRight: "M5 6l4 4l-4 4M9.5 6l4 4l-4 4",
  upload: "M10 13V3.8M6.4 7.2L10 3.6l3.6 3.6M4 13.5v1.8c0 .9.8 1.7 1.7 1.7h8.6c.9 0 1.7-.8 1.7-1.7v-1.8",
  check: "M5 10.5l3.2 3.2L15 6.8",
  arrowUR: "M6.5 13.5l7-7M8 6.5h5.5V12",
  sun: "M10 6.6a3.4 3.4 0 1 1 0 6.8a3.4 3.4 0 1 1 0-6.8zM10 2.5v1.6M10 15.9v1.6M2.5 10h1.6M15.9 10h1.6M4.7 4.7l1.1 1.1M14.2 14.2l1.1 1.1M4.7 15.3l1.1-1.1M14.2 5.8l1.1-1.1",
  moon: "M15.8 12.6A6.5 6.5 0 0 1 7.4 4.2a6.5 6.5 0 1 0 8.4 8.4z",
  sparkle: "M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6zM15.5 13.5l.6 1.4l1.4.6l-1.4.6l-.6 1.4l-.6-1.4l-1.4-.6l1.4-.6z",
  spark: "M10 1.5l2 6.5l6.5 2l-6.5 2l-2 6.5l-2-6.5l-6.5-2l6.5-2z",
  menu: "M3.5 6h13M3.5 10h13M3.5 14h13",
  x: "M5.5 5.5l9 9M14.5 5.5l-9 9",
  shield: "M10 2.5l6 2.4v4.4c0 4-2.6 6.6-6 8.2c-3.4-1.6-6-4.2-6-8.2V4.9zM7.4 10l1.9 1.9l3.4-3.9",
  wave: "M3 10h1M6 7.5v5M9 5v10M12 7v6M15 8.5v3M17 10h.5",
  trash: "M4 6h12M8 6V4.5h4V6M5.5 6l.7 10c.1.8.7 1.4 1.5 1.4h4.6c.8 0 1.4-.6 1.5-1.4l.7-10",
  mic: "M10 2.8c1.4 0 2.6 1.2 2.6 2.6v4.2c0 1.4-1.2 2.6-2.6 2.6s-2.6-1.2-2.6-2.6V5.4c0-1.4 1.2-2.6 2.6-2.6zM5 9.4c0 2.8 2.2 5 5 5s5-2.2 5-5M10 14.4v2.8",
} as const;

export type IconName = keyof typeof I;

// Each menu destination's icon, by its route (nav-config's hrefs).
export const NAV_ICON: Record<string, IconName> = {
  "/dashboard": "grid",
  "/leads": "users",
  "/calendar": "calendar",
  "/templates": "doc",
  "/analytics": "bars",
  "/team": "team",
  "/settings": "sliders",
  "/feedback": "chat",
  "/admin": "shield",
};

export function navIcon(href: string): IconName {
  return NAV_ICON[href] ?? "grid";
}

type IconProps = {
  name: IconName;
  size?: number;
  stroke?: number;
  className?: string;
  // Filled shapes (the plan card's sparks) instead of a stroke.
  filled?: boolean;
};

export function Icon({ name, size = 20, stroke = 1.6, className, filled = false }: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      focusable="false"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth={filled ? undefined : stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={I[name]} />
    </svg>
  );
}
