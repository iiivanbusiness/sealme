// The Dashboard's line icons, drawn on a 20x20 box (the approved violet
// prototype's set), and one small component to draw them.

export const ICON = {
  phone: "M6.6 3.2L4.7 3c-.9 0-1.7.8-1.6 1.7c.4 6.6 5.6 11.8 12.2 12.2c.9.1 1.7-.7 1.7-1.6l-.2-1.9c-.1-.5-.4-.9-.9-1.1l-2.2-.8c-.5-.2-1.1 0-1.4.4l-.8 1c-1.9-.9-3.4-2.4-4.3-4.3l1-.8c.4-.3.6-.9.4-1.4l-.8-2.2c-.2-.5-.6-.8-1.2-.9z",
  send: "M17 3L8.6 11.4M17 3l-5.3 14l-3.1-5.6L3 8.3z",
  pen: "M12.8 4.2l3 3l-8.2 8.2l-3.6.6l.6-3.6zM11.3 5.7l3 3",
  dollar: "M10 2.8v14.4M13.4 6.3c-.6-1-1.8-1.6-3.4-1.6c-1.9 0-3.3 1-3.3 2.5c0 3.5 7 1.7 7 5.3c0 1.6-1.5 2.7-3.7 2.7c-1.8 0-3.1-.8-3.7-2",
  upload: "M10 13V3.8M6.4 7.2L10 3.6l3.6 3.6M4 13.5v1.8c0 .9.8 1.7 1.7 1.7h8.6c.9 0 1.7-.8 1.7-1.7v-1.8",
  mic: "M10 2.8c1.4 0 2.6 1.2 2.6 2.6v4.2c0 1.4-1.2 2.6-2.6 2.6s-2.6-1.2-2.6-2.6V5.4c0-1.4 1.2-2.6 2.6-2.6zM5 9.4c0 2.8 2.2 5 5 5s5-2.2 5-5M10 14.4v2.8",
  check: "M5 10.5l3.2 3.2L15 6.8",
  arrowUR: "M6.5 13.5l7-7M8 6.5h5.5V12",
  chevLeft: "M12 6l-4 4l4 4",
  chevRight: "M8 6l4 4l-4 4",
  x: "M5.5 5.5l9 9M14.5 5.5l-9 9",
  eye: "M2.5 10s2.7-5 7.5-5s7.5 5 7.5 5s-2.7 5-7.5 5s-7.5-5-7.5-5zM10 7.8a2.2 2.2 0 1 1 0 4.4a2.2 2.2 0 1 1 0-4.4z",
  doc: "M5.9 2.5h8.2c.8 0 1.4.6 1.4 1.4v12.2c0 .8-.6 1.4-1.4 1.4H5.9c-.8 0-1.4-.6-1.4-1.4V3.9c0-.8.6-1.4 1.4-1.4zM7.5 7h5M7.5 10h5M7.5 13h3",
  shield: "M10 2.5l6 2.4v4.4c0 4-2.6 6.6-6 8.2c-3.4-1.6-6-4.2-6-8.2V4.9zM7.4 10l1.9 1.9l3.4-3.9",
  todo: "M3.8 5.5l1 1l1.8-2M3.8 11l1 1l1.8-2M9 5.5h7.5M9 11h7.5M9 16h5M4.2 16h1.6",
  wave: "M3 10h1M6 7.5v5M9 5v10M12 7v6M15 8.5v3M17 10h.5",
  gear: "M10 7.3a2.7 2.7 0 1 1 0 5.4a2.7 2.7 0 1 1 0-5.4zM10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M4.7 15.3l1.6-1.6M13.7 6.3l1.6-1.6",
  warn: "M10 3.2l7.4 13H2.6zM10 8.2v3.6M10 14.1h.01",
} as const;

export type IconName = keyof typeof ICON;

export function Icon({ name, size = 18, stroke = 1.7, className }: { name: IconName; size?: number; stroke?: number; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ display: "block", flex: "none" }}
    >
      <path d={ICON[name]} />
    </svg>
  );
}
