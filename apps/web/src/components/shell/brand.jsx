// DCL brand: the Dewan logo and the plant photo, as in the DCL_Sales frontend (adopted 30 Nov 2026).
// Images live in public/brand/.

/** The white Dewan Cement logo (for dark backgrounds). */
export function DewanLogo({ className = 'size-16' }) {
  return (
    // a plain <img>: small static file, no resizing needed
    <img
      src="/brand/dewan-logo-white.png"
      alt="Dewan Cement Limited"
      className={`object-contain drop-shadow-[0_2px_7px_rgb(0_0_0/40%)] ${className}`}
    />
  );
}

/** Sidebar header: plant photo, logo, company name and the operations caption. */
export function BrandBlock() {
  return (
    <div className="brand-photo brand-photo--sidebar h-[190px] shrink-0 text-white">
      <div className="flex items-center gap-3 px-3 pt-5">
        <DewanLogo className="size-[62px]" />
        <div className="h-12 border-l border-white/60" aria-hidden="true" />
        <div className="flex flex-col text-[13px] font-extrabold leading-tight [text-shadow:0_2px_8px_rgb(0_0_0/45%)]">
          <span>Dewan Cement</span>
          <span>Limited</span>
          <span className="mt-1.5 text-[11px] font-bold text-white/90">Sales Module</span>
        </div>
      </div>
      <div className="absolute inset-x-3.5 bottom-4 flex items-center gap-2.5 whitespace-nowrap text-[9px] font-extrabold tracking-[0.14em]">
        <span className="h-0.5 w-[17px] bg-brand-orange" aria-hidden="true" />
        KARACHI &amp; HATTAR OPERATIONS
      </div>
    </div>
  );
}
