import { cn } from '@/lib/utils'

/** Kuro without the tile, from public/kuro.svg, with eyes that can close. */
export function Kuro({ asleep = false, className }: { asleep?: boolean; className?: string }) {
  const lid = 'transition-opacity duration-150'
  return (
    <svg viewBox="8 4 48 59" aria-hidden className={className}>
      <ellipse cx="32" cy="60" rx="17" ry="2.2" fill="#e2d8c8" />
      <g fill="#2a2a33"><circle cx="49" cy="45" r="5.5" /><circle cx="21" cy="51" r="7" /><circle cx="43" cy="51" r="7" /></g>
      <g fill="#14141a">
        <ellipse cx="32" cy="46" rx="11.5" ry="11" />
        <rect x="23" y="48" width="6" height="8" rx="3" /><rect x="35" y="48" width="6" height="8" rx="3" />
        <circle cx="26" cy="56.5" r="4.4" /><circle cx="38" cy="56.5" r="4.4" />
        <circle cx="32" cy="10" r="4.6" /><circle cx="28" cy="11.5" r="3.4" /><circle cx="36" cy="11.5" r="3.4" />
        <circle cx="19.5" cy="25" r="6.5" /><circle cx="19.5" cy="31" r="5" /><circle cx="44.5" cy="25" r="6.5" /><circle cx="44.5" cy="31" r="5" />
        <ellipse cx="32" cy="22.5" rx="12" ry="12.5" /><ellipse cx="32" cy="31" rx="6.8" ry="6.2" /><ellipse cx="32" cy="33" rx="9" ry="4" />
        <circle cx="26" cy="37" r="4.5" /><circle cx="32" cy="38.5" r="4.8" /><circle cx="38" cy="37" r="4.5" />
      </g>
      <g className={cn(lid, asleep && 'opacity-0')}>
        <circle cx="26.5" cy="22" r="3" fill="#f4eee4" /><circle cx="37.5" cy="22" r="3" fill="#f4eee4" />
        <circle cx="26.8" cy="22.3" r="1.9" fill="#14141a" /><circle cx="37.8" cy="22.3" r="1.9" fill="#14141a" />
        <circle cx="27.4" cy="21.5" r=".7" fill="#fff" /><circle cx="38.4" cy="21.5" r=".7" fill="#fff" />
      </g>
      <path className={cn(lid, !asleep && 'opacity-0')} d="M23.7 22.2c1.4 1.7 4.2 1.7 5.6 0M34.7 22.2c1.4 1.7 4.2 1.7 5.6 0" stroke="#f4eee4" strokeWidth="1" fill="none" strokeLinecap="round" />
      <ellipse cx="32" cy="28.4" rx="3" ry="2.1" fill="#3a3a46" /><ellipse cx="31.2" cy="27.8" rx="1" ry=".55" fill="#8a8a98" />
      <path d="M32 30.4v1.6M32 32c-1.3 1.4-3 1.5-4 .5M32 32c1.3 1.4 3 1.5 4 .5" stroke="#5a5a68" strokeWidth=".9" fill="none" strokeLinecap="round" />
      <circle cx="32" cy="40.5" r="1.9" fill="#e0524d" />
      <path d="M24.6 57.2v1.4M27.4 57.2v1.4M36.6 57.2v1.4M39.4 57.2v1.4" stroke="#3a3a46" strokeWidth=".7" strokeLinecap="round" />
    </svg>
  )
}
