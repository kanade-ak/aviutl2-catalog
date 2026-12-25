import type { SidebarIconProps } from '@/layouts/app-shell/components/SidebarButton';

// lucide の rotate-ccw-clock アイコン (lucide-react 0.577 に未収録のためローカル定義)
export default function RotateCcwClockIcon({
  size = 20,
  className,
  'aria-hidden': ariaHidden = true,
}: SidebarIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden={ariaHidden}
    >
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </svg>
  );
}
