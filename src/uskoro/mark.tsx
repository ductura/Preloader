// Znak Ducture: isti SVG kao `DucturaMark` u Institution_front_web_chrome
// (packages/ui/src/components/side-shell/rail-icons.tsx): viewBox 0 0 120 120, potezi #faf9f5, #c8aa6e i #8fb0e0.
// Isti potezi su u `public/favicon.svg`; `test/uskoro.test.ts` provjerava da se ne razilaze.

/** Potezi znaka, bez omotača: dijele ih stranica i favicon. */
export const MARK_STROKES = [
  { d: 'M38 22 V98', stroke: '#faf9f5', strokeWidth: 40 },
  { d: 'M38 22 C104 22 104 98 38 98', stroke: '#faf9f5', strokeWidth: 40 },
  { d: 'M38 22 C104 22 104 98 38 98', stroke: '#c8aa6e', strokeWidth: 24 },
  { d: 'M38 22 V98', stroke: '#8fb0e0', strokeWidth: 24 },
  { d: 'M38 22 V48', stroke: '#8fb0e0', strokeWidth: 24 },
  { d: 'M38 98 C60 98 76 94 86 84', stroke: '#c8aa6e', strokeWidth: 24, opacity: '.85' },
] as const;

export function DucturaMark() {
  return (
    <svg className="mark" viewBox="0 0 120 120" width="120" height="120" aria-hidden="true" focusable="false">
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {MARK_STROKES.map((s, i) => (
          <path key={i} d={s.d} stroke={s.stroke} strokeWidth={s.strokeWidth} opacity={'opacity' in s ? s.opacity : undefined} />
        ))}
      </g>
    </svg>
  );
}
