import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      resend: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      updateUser: vi.fn(),
      signOut: vi.fn(),
    },
  },
}));

import { KepvraLogo } from '../components/KepvraLogo';
import { MobileSplashScreen } from '../components/MobileSplashScreen';
import { Sidebar } from '../components/Sidebar';
import { Home } from '../pages/Home';
import { Settings } from '../pages/Settings';
import { Household } from '../pages/Household';
import { HouseholdMember } from '../sync/types';

const mockMember: HouseholdMember = {
  id: 'm_1',
  household_id: 'h_1',
  user_id: 'u_1',
  name: 'Durga Prasad',
  role: 'Owner',
  initials: 'DP',
  created_at: '2026-01-01T00:00:00Z',
};

describe('KEPVRA Brand & Logo System', () => {
  it('renders Full, Compact, Icon, and Splash logo variants with exact brand artwork', () => {
    const fullHtml = renderToStaticMarkup(<KepvraLogo variant="full" />);
    expect(fullHtml).toContain('KEPVRA');
    expect(fullHtml).toContain('#381F0E');
    expect(fullHtml).toContain('#E68F24');
    expect(fullHtml).toContain('#CE501E');

    const compactHtml = renderToStaticMarkup(<KepvraLogo variant="compact" />);
    expect(compactHtml).toContain('KEPVRA');
    expect(compactHtml).toContain('#381F0E');
    expect(compactHtml).toContain('#CE501E');

    const iconHtml = renderToStaticMarkup(<KepvraLogo variant="icon" />);
    expect(iconHtml).toContain('KEPVRA Leaf Icon');
    expect(iconHtml).toContain('#CE501E');

    const splashHtml = renderToStaticMarkup(<KepvraLogo variant="splash" showTagline={true} />);
    expect(splashHtml).toContain('KEPVRA');
    expect(splashHtml).toContain('Simplify Home. Organize Life.');
  });

  it('renders KEPVRA mobile splash screen with Kept cream background & safe-area support', () => {
    const html = renderToStaticMarkup(<MobileSplashScreen />);
    expect(html).toContain('KEPVRA');
    expect(html).toContain('Simplify Home. Organize Life.');
    expect(html).toContain('#FAF7F2');
    expect(html).toContain('#C85A32');
    expect(html).toContain('env(safe-area-inset-top');
    expect(html).toContain('env(safe-area-inset-bottom');
  });

  it('renders full KEPVRA logo in desktop Sidebar without old Kept branding', () => {
    const html = renderToStaticMarkup(
      <Sidebar
        currentTab="home"
        onSelectTab={vi.fn()}
        members={[mockMember]}
        onInviteMember={vi.fn()}
        onOpenSyncModal={vi.fn()}
        isOnline={true}
        pendingCount={0}
      />
    );
    expect(html).toContain('KEPVRA');
    expect(html).not.toMatch(/\bKept\b/);
  });

  it('renders KEPVRA branding and tagline in Home without old Kept branding', () => {
    const html = renderToStaticMarkup(
      <Home
        currentMember={mockMember}
        items={[]}
        meals={[]}
        onNavigate={vi.fn()}
        onOpenSyncModal={vi.fn()}
      />
    );
    expect(html).toContain('KEPVRA');
    expect(html).toContain('Simplify Home. Organize Life.');
    expect(html).not.toMatch(/\bKept\b/);
    expect(html).not.toContain('Good food');
  });

  it('renders KEPVRA branding in Settings and Household without old Kept strings', () => {
    const settingsHtml = renderToStaticMarkup(
      <Settings
        currentMember={mockMember}
        members={[mockMember]}
        onSelectMember={vi.fn()}
        onRefreshAllData={vi.fn()}
        onSignOut={vi.fn()}
      />
    );
    expect(settingsHtml).toContain('About KEPVRA');
    expect(settingsHtml).not.toMatch(/\bKept\b/);

    const householdHtml = renderToStaticMarkup(
      <Household
        members={[mockMember]}
        currentMember={mockMember}
        onOpenInviteModal={vi.fn()}
      />
    );
    expect(householdHtml).toContain('Simplify Home.');
    expect(householdHtml).not.toContain('Good food');
  });
});
