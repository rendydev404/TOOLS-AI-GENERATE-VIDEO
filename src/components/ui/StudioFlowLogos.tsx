export function StudioFlowLogo({
  size = 32,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 select-none ${className}`}
      aria-label="Logo UGC Marketing"
    >
      <rect x="0" y="0" width="40" height="40" rx="11" fill="#FFFFFF" />
      <path d="M10 10L29 8.5L29.5 13.5L10.5 15L10 10Z" fill="#111111" />
      <rect x="11" y="18" width="18" height="3.8" rx="1" fill="#111111" />
      <rect x="11" y="24" width="13" height="3.8" rx="1" fill="#111111" />
      <rect x="11" y="30" width="7" height="3.8" rx="1.9" fill="#2B6AD2" />
    </svg>
  );
}
