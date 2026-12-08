import React from 'react';
import { cn } from '../lib/utils';

export type KepvraLogoVariant = 'full' | 'compact' | 'icon' | 'splash';

export interface KepvraLogoProps {
  variant?: KepvraLogoVariant;
  showTagline?: boolean;
  className?: string;
}

/** Exact terracotta split-leaf path matching public/kepvra-icon.svg (512x512 space). */
const EXACT_LEAF_PATH =
  'M173 465 L209 465 L220 431 C332 426, 444 316, 428 40 C392 94, 342 122, 268 148 C168 184, 96 290, 165 382 C192 315, 258 214, 365 158 C272 224, 214 312, 188 396 L173 465 Z';

/**
 * Centralized KEPVRA brand logo component matching the exact supplied artwork:
 * - Dark espresso-charcoal (#381F0E) tapered house roof with chimney & KEPVRA serif wordmark
 * - Warm golden-amber (#E68F24) 4-pane window
 * - Rich burnt terracotta (#CE501E) split-leaf, right crescent, and bottom wave swoosh
 */
export const KepvraLogo: React.FC<KepvraLogoProps> = ({
  variant = 'full',
  showTagline = variant === 'splash',
  className,
}) => {
  // 1. ICON: Exact standalone terracotta leaf from kepvra-icon.svg
  if (variant === 'icon') {
    return (
      <svg
        viewBox="0 0 512 512"
        className={cn('w-10 h-10 shrink-0 select-none', className)}
        role="img"
        aria-label="KEPVRA Leaf Icon"
        fill="none"
      >
        <path fill="#CE501E" fillRule="evenodd" d={EXACT_LEAF_PATH} />
      </svg>
    );
  }

  // 2. COMPACT: Crisp horizontal header lockup with KEPVRA wordmark + exact leaf
  if (variant === 'compact') {
    return (
      <div
        className={cn(
          'inline-flex items-center gap-1.5 select-none shrink-0',
          className
        )}
      >
        <span className="font-serif text-[22px] sm:text-2xl font-bold tracking-[0.03em] text-[#381F0E] leading-none">
          KEPVRA
        </span>
        <svg
          className="w-5 h-5 sm:w-6 sm:h-6 -mt-2 shrink-0"
          viewBox="0 0 512 512"
          fill="none"
          role="img"
          aria-label="KEPVRA"
        >
          <path fill="#CE501E" fillRule="evenodd" d={EXACT_LEAF_PATH} />
        </svg>
      </div>
    );
  }

  // 3 & 4. FULL & SPLASH: Exact house-roof + chimney + 4-pane window + leaf + crescent + swoosh logo
  const isSplash = variant === 'splash';
  const viewBoxHeight = showTagline ? 222 : 194;

  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center select-none w-full',
        isSplash
          ? 'max-w-[300px] sm:max-w-[340px]'
          : 'max-w-[235px] sm:max-w-[265px]',
        className
      )}
    >
      <svg
        viewBox={`0 0 380 ${viewBoxHeight}`}
        className="w-full h-auto"
        role="img"
        aria-label={showTagline ? 'KEPVRA — Simplify Home. Organize Life.' : 'KEPVRA'}
        fill="none"
      >
        {/* Tapered House Gable Roof with small Chimney */}
        <path
          d="M108 90 L198 20 L226 42 L226 30 L242 30 L242 54 L256 66 L256 80 L198 35 L114 90 Z"
          fill="#381F0E"
        />

        {/* Centered Warm 4-Pane Window beneath peak */}
        <g fill="#E68F24">
          <rect x="184" y="56" width="11.5" height="11.5" rx="1.6" />
          <rect x="198.5" y="56" width="11.5" height="11.5" rx="1.6" />
          <rect x="184" y="70.5" width="11.5" height="11.5" rx="1.6" />
          <rect x="198.5" y="70.5" width="11.5" height="11.5" rx="1.6" />
        </g>

        {/* Right Framing Terracotta Crescent Swoosh */}
        <path
          d="M294 74 C338 80, 355 112, 314 140 C340 112, 329 88, 290 80 Z"
          fill="#CE501E"
        />

        {/* Exact Terracotta Leaf tucked above R/A */}
        <g transform="translate(242, 6) scale(0.185)">
          <path fill="#CE501E" fillRule="evenodd" d={EXACT_LEAF_PATH} />
        </g>

        {/* KEPVRA Wordmark in Playfair Display */}
        <text
          x="36"
          y="148"
          fill="#381F0E"
          fontFamily="'Playfair Display', Georgia, serif"
          fontWeight="700"
          fontSize="68"
          letterSpacing="-1"
        >
          K
        </text>
        <text
          x="93"
          y="145"
          fill="#381F0E"
          fontFamily="'Playfair Display', Georgia, serif"
          fontWeight="700"
          fontSize="51"
          letterSpacing="2.5"
        >
          EPVRA
        </text>

        {/* Bottom Flowing Terracotta S-Curve Wave */}
        <path
          d="M66 156 C96 184, 134 190, 178 176 C220 163, 256 154, 294 159 C256 147, 214 154, 174 166 C130 180, 96 176, 66 156 Z"
          fill="#CE501E"
        />

        {/* Splash Tagline: —— Simplify Home. Organize Life. —— */}
        {showTagline && (
          <g>
            <line
              x1="28"
              y1="208"
              x2="74"
              y2="208"
              stroke="#CE501E"
              strokeWidth="1.2"
              strokeOpacity="0.6"
            />
            <text
              x="190"
              y="212"
              textAnchor="middle"
              fill="#77736D"
              fontFamily="'Playfair Display', Georgia, serif"
              fontStyle="italic"
              fontWeight="500"
              fontSize="14.5"
              letterSpacing="0.3"
            >
              Simplify Home. Organize Life.
            </text>
            <line
              x1="306"
              y1="208"
              x2="352"
              y2="208"
              stroke="#CE501E"
              strokeWidth="1.2"
              strokeOpacity="0.6"
            />
          </g>
        )}
      </svg>
    </div>
  );
};
