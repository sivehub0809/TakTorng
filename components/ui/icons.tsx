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
