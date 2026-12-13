import { Link } from 'react-router-dom';
import { useSettings } from '@/hooks/data';

/**
 * Uses the original S&B logo once a Super Admin uploads it (Platform Settings → Branding).
 * Until then the platform name is shown as clean text branding — no substitute symbol is invented.
 */
export function Logo({ light = false, compact = false }: { light?: boolean; compact?: boolean }) {
  const { data } = useSettings();
  const logo = data?.branding.logo_url;
  return (
    <Link to="/" className="flex items-center gap-3" aria-label="S&B — PU Affiliate Network home">
      {logo ? (
        <img src={logo} alt="S&B — PU Affiliate Network" className={compact ? 'h-9 w-auto' : 'h-11 w-auto'} />
      ) : (
        <span className={`font-serif text-2xl font-bold tracking-tight ${light ? 'text-white' : 'text-navy'}`}>S&amp;B</span>
      )}
      {!compact && (
        <span className={`hidden flex-col leading-tight sm:flex ${light ? 'text-white' : 'text-navy'}`}>
          <span className="text-[11px] font-semibold tracking-[0.18em]">PU AFFILIATE NETWORK</span>
          <span className={`text-[10px] tracking-[0.2em] ${light ? 'text-slate-300' : 'text-slatetext'}`}>S&amp;B PLATFORM</span>
        </span>
      )}
    </Link>
  );
}
