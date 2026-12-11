import type { ReactNode } from "react";

/** Stroke icons for the feedback layer, on the app's 24 px grid. */
function Svg({ size = 20, children }: { size?: number; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const FeedbackIcon = () => (
  <Svg size={24}>
    <path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.2A7.5 7.5 0 1 1 20 11.5z" />
    <path d="M9 14.5l.6-2.2 4.6-4.6 1.6 1.6-4.6 4.6z" />
  </Svg>
);
export const PenIcon = () => (
  <Svg>
    <path d="M4.5 19.5l4-1 10.5-10.5-3-3L5.5 15.5z" />
  </Svg>
);
export const ArrowIcon = () => (
  <Svg>
    <path d="M5 19L19 5" />
    <path d="M10 5h9v9" />
  </Svg>
);
export const UndoIcon = () => (
  <Svg>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Svg>
);
export const RedoIcon = () => (
  <Svg>
    <path d="M15 14l5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </Svg>
);
export const ZoomInIcon = () => (
  <Svg>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5L20 20M10.5 8v5M8 10.5h5" />
  </Svg>
);
export const ZoomOutIcon = () => (
  <Svg>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5L20 20M8 10.5h5" />
  </Svg>
);
export const CloseIcon = () => (
  <Svg size={18}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);
