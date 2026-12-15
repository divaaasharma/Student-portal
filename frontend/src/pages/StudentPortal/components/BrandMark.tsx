import React from "react";

/** Medical cross set on a graduation cap. Decorative; the adjacent wordmark carries the name. */
const BrandMark: React.FC<{ className?: string }> = ({ className = "" }) => (
  <span
    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 ${className}`}
    aria-hidden
  >
    <svg viewBox="0 0 32 32" className="h-5 w-5">
      <path d="M4 14.5 16 8l12 6.5-12 6.5L4 14.5Z" fill="#F8FAFC" />
      <path d="M16 21v5" stroke="#F8FAFC" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M22 17.2v2.2c0 2.4-2.6 4.2-6 4.2s-6-1.8-6-4.2v-2.2" fill="none" stroke="#93C5FD" strokeWidth="1.4" />
      <path d="M14.6 12.2h2.8v2.1h2.1v2.8h-2.1v2.1h-2.8v-2.1h-2.1v-2.8h2.1v-2.1Z" fill="#1D63ED" />
    </svg>
  </span>
);

export default BrandMark;
