import React from 'react';
import { KepvraLogo } from './KepvraLogo';
import { cn } from '../lib/utils';

interface MobileSplashScreenProps {
  isExiting?: boolean;
}

/**
 * Mobile launch splash screen for KEPVRA.
 * Uses the exact Kept warm cream (#FAF7F2), clean warm border (#E8E2D8),
 * and restrained terracotta (#C85A32) colors while respecting device safe areas.
 */
export const MobileSplashScreen: React.FC<MobileSplashScreenProps> = ({
  isExiting = false,
}) => {
  return (
    <div
      className={cn(
        'fixed inset-0 z-[100] md:hidden flex flex-col justify-between overflow-hidden kepvra-paper-bg transition-opacity duration-350 ease-out select-none',
        isExiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      )}
      style={{
        height: '100dvh',
        backgroundColor: '#FAF7F2',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
      }}
      role="status"
      aria-label="Loading KEPVRA"
    >
      {/* Top minimal spacing */}
      <div className="relative w-full pointer-events-none shrink-0 h-16" aria-hidden="true">
        <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-[#F4EFEA]/80 blur-2xl" />
      </div>

      {/* Center Hero: Prominent KEPVRA Full Splash Logo + Tagline + Minimal Terracotta Spinner */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 -mt-4 animate-kepvra-reveal">
        <KepvraLogo variant="splash" showTagline={true} />

        <div className="mt-8 flex items-center justify-center">
          <svg className="w-7 h-7 animate-spin" viewBox="0 0 36 36" fill="none">
            <circle
              cx="18"
              cy="18"
              r="14"
              stroke="#E8E2D8"
              strokeWidth="3"
            />
            <path
              d="M18 4 A14 14 0 0 1 32 18"
              stroke="#C85A32"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </main>

      {/* Bottom subtle warm anchor */}
      <div className="relative w-full pointer-events-none shrink-0 h-16" aria-hidden="true">
        <div className="absolute -bottom-12 -left-12 w-48 h-48 rounded-full bg-[#F4EFEA]/80 blur-2xl" />
      </div>
    </div>
  );
};
