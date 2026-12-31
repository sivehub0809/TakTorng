import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const baseProps: IconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
  focusable: false,
};

/** Simple original line icons — they inherit color from the surrounding text. */

export function EyeIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M2.6 12S6.1 5.8 12 5.8 21.4 12 21.4 12 17.9 18.2 12 18.2 2.6 12 2.6 12Z" />
      <circle cx="12" cy="12" r="2.9" />
    </svg>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4 4l16 16" />
      <path d="M9.9 6.2A9.6 9.6 0 0 1 12 5.8c5.9 0 9.4 6.2 9.4 6.2a16.9 16.9 0 0 1-2.9 3.6" />
      <path d="M6.4 7.4A16.4 16.4 0 0 0 2.6 12s3.5 6.2 9.4 6.2c1.2 0 2.3-.2 3.3-.6" />
      <path d="M10.2 10.2a2.9 2.9 0 0 0 3.6 3.6" />
    </svg>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M19 12H5" />
      <path d="M11 6l-6 6 6 6" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M5 12.6l4.2 4.2L19 7.2" />
    </svg>
  );
}

export function MailIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3" y="5.5" width="18" height="13" rx="3" />
      <path d="M4.5 8l6.4 4.6a2 2 0 0 0 2.2 0L19.5 8" />
    </svg>
  );
}

export function KeyIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="8" cy="15.5" r="4" />
      <path d="M11 12.5l8.5-8.5" />
      <path d="M16 7.5l2.6 2.6" />
      <path d="M13.6 9.9l2 2" />
    </svg>
  );
}

export function HomeIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M3.5 10.6L12 3.8l8.5 6.8" />
      <path d="M5.5 9.4V19a1.2 1.2 0 0 0 1.2 1.2h10.6a1.2 1.2 0 0 0 1.2-1.2V9.4" />
      <path d="M9.6 20.2v-5.4h4.8v5.4" />
    </svg>
  );
}

export function UsersIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="9.2" cy="8.6" r="3.4" />
      <path d="M2.8 19.4c.5-3.1 3.1-5 6.4-5s5.9 1.9 6.4 5" />
      <path d="M15.6 5.6a3.2 3.2 0 0 1 0 6.1" />
      <path d="M17.4 14.8c2 .6 3.4 2.2 3.8 4.6" />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="11" cy="11" r="6.4" />
      <path d="M15.8 15.8 20.5 20.5" />
    </svg>
  );
}

export function UserIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="8.2" r="3.8" />
      <path d="M4.6 20c.6-3.6 3.6-5.7 7.4-5.7s6.8 2.1 7.4 5.7" />
    </svg>
  );
}

export function BellIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M6.2 10a5.8 5.8 0 0 1 11.6 0c0 4 1.4 5.4 2 6H4.2c.6-.6 2-2 2-6Z" />
      <path d="M9.7 19a2.5 2.5 0 0 0 4.6 0" />
    </svg>
  );
}

export function BellOffIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M6.2 10a5.8 5.8 0 0 1 8.6-5" />
      <path d="M17.8 10.4c0 3.7 1.4 5 2 5.6H8.2" />
      <path d="M4.2 16c.6-.6 2-1.9 2-5.8c0-.6.1-1.2.2-1.8" />
      <path d="M9.7 19a2.5 2.5 0 0 0 4.6 0" />
      <path d="M3.5 3.5l17 17" />
    </svg>
  );
}

export function HeartIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 20.2S3.8 15.4 3.8 9.3a4.5 4.5 0 0 1 8.2-2.3 4.5 4.5 0 0 1 8.2 2.3c0 6.1-8.2 10.9-8.2 10.9Z" />
    </svg>
  );
}

export function CommentIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M20.2 11.6a8 8 0 0 1-11.8 7L4 20l1.5-4.1a8 8 0 1 1 14.7-4.3Z" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="5.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V4.8h5V7" />
      <path d="M6.6 7l.8 12a1.4 1.4 0 0 0 1.4 1.3h6.4a1.4 1.4 0 0 0 1.4-1.3l.8-12" />
      <path d="M10.2 10.8v5.8" />
      <path d="M13.8 10.8v5.8" />
    </svg>
  );
}

export function ImageIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3.4" y="4.6" width="17.2" height="14.8" rx="2.8" />
      <circle cx="8.6" cy="9.6" r="1.5" />
      <path d="M4.4 17l4.7-4.4 3.3 3 2.5-2.2 4.7 4.1" />
    </svg>
  );
}

export function XIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </svg>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 19V5" />
      <path d="M6 11l6-6 6 6" />
    </svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

export function VideoIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3.2" y="5.4" width="13.2" height="13.2" rx="3" />
      <path d="M16.4 10.2l4.4-2.6v8.8l-4.4-2.6" />
    </svg>
  );
}

export function SendIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.4 11.4 20 4l-3.3 16-4.4-6.3L4.4 11.4Z" />
      <path d="M12.3 13.7 20 4" />
    </svg>
  );
}

export function PencilIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.2 19.8 8 19l10.9-10.9a2.2 2.2 0 0 0-3.1-3.1L4.9 15.9l-.7 3.9Z" />
      <path d="M14.4 6.4l3.2 3.2" />
    </svg>
  );
}

export function RepostIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M16.6 3.4 20 6.8l-3.4 3.4" />
      <path d="M4 11V9.4A2.6 2.6 0 0 1 6.6 6.8H20" />
      <path d="M7.4 20.6 4 17.2l3.4-3.4" />
      <path d="M20 13v1.6a2.6 2.6 0 0 1-2.6 2.6H4" />
    </svg>
  );
}

export function ShareIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 15V3.6" />
      <path d="M8.2 7.2 12 3.4l3.8 3.8" />
      <path d="M5 12.4v6.2a1.6 1.6 0 0 0 1.6 1.6h10.8a1.6 1.6 0 0 0 1.6-1.6v-6.2" />
    </svg>
  );
}

export function LinkIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M10.2 13.6a4.6 4.6 0 0 0 6.5 0l2.4-2.4a4.6 4.6 0 0 0-6.5-6.5l-1.3 1.3" />
      <path d="M13.8 10.4a4.6 4.6 0 0 0-6.5 0l-2.4 2.4a4.6 4.6 0 0 0 6.5 6.5l1.3-1.3" />
    </svg>
  );
}

export function ReplyIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M9.2 14.2 4.6 9.6l4.6-4.6" />
      <path d="M4.6 9.6h10.2a5.4 5.4 0 0 1 5.4 5.4v4.2" />
    </svg>
  );
}

export function ChatIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M20.2 11.6a8 8 0 0 1-11.8 7L4 20l1.5-4.1a8 8 0 1 1 14.7-4.3Z" />
      <circle cx="8.8" cy="11.6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="11.6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="15.2" cy="11.6" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 7.4V12l3 1.8" />
    </svg>
  );
}

export function CheckCheckIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M2.6 12.7l3.9 3.9L12.8 10" />
      <path d="M9.6 16.6l1 1L21.4 6.8" />
    </svg>
  );
}

export function ArrowDownIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 5v14" />
      <path d="M6 13l6 6 6-6" />
    </svg>
  );
}

export function MicIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3" />
      <path d="M8.5 21h7" />
    </svg>
  );
}

export function LocationIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 21s6.5-5.4 6.5-10.5a6.5 6.5 0 1 0-13 0C5.5 15.6 12 21 12 21Z" />
      <circle cx="12" cy="10.5" r="2.4" />
    </svg>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="5" y="10.4" width="14" height="9.6" rx="2.4" />
      <path d="M8.2 10.4V7.8a3.8 3.8 0 0 1 7.6 0v2.6" />
      <circle cx="12" cy="15.2" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function UnlockIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="5" y="10.4" width="14" height="9.6" rx="2.4" />
      <path d="M8.2 10.4V7.8a3.8 3.8 0 0 1 7.1-1.9" />
      <circle cx="12" cy="15.2" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function CopyIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="8.6" y="8.6" width="10.8" height="10.8" rx="2.4" />
      <path d="M15.4 8.6V6.8a2.4 2.4 0 0 0-2.4-2.4H6.8a2.4 2.4 0 0 0-2.4 2.4V12a2.4 2.4 0 0 0 2.4 2.4h1.8" />
    </svg>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 3.2 19 6v5.4c0 4.4-2.9 7.5-7 9.4-4.1-1.9-7-5-7-9.4V6l7-2.8Z" />
      <path d="M8.8 11.8l2.2 2.2 4.2-4.4" />
    </svg>
  );
}
