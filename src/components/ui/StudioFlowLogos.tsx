/** Tanda logo Video Jualan (tas belanja merah + tombol putar + centang). Dipakai juga di favicon dan landing. */
export function VideoJualanMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 select-none ${className}`}
      aria-hidden="true"
    >
      <MarkPaths />
    </svg>
  );
}

function MarkPaths() {
  return (
    <>
      <path d="M14 13v-2a6 6 0 0 1 12 0v2" fill="none" stroke="#0f0f0f" strokeWidth="3" strokeLinecap="round" />
      <path d="M7 13h26l-2.2 21.5a3 3 0 0 1-3 2.5H12.2a3 3 0 0 1-3-2.5z" fill="#ff0000" />
      <path d="M17 20.5v9l8-4.5z" fill="#fff" />
      <circle cx="31" cy="11" r="4.2" fill="#0f0f0f" />
      <path d="M29.3 11l1.2 1.2 2.2-2.4" fill="none" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
}

/** Logo di aplikasi (latar gelap): tanda Video Jualan di atas kotak putih membulat supaya gagang hitamnya tetap terlihat. */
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
      aria-label="Logo Video Jualan"
    >
      <rect x="0" y="0" width="40" height="40" rx="11" fill="#FFFFFF" />
      <g transform="translate(20 20) scale(0.8) translate(-21 -21)">
        <MarkPaths />
      </g>
    </svg>
  );
}
