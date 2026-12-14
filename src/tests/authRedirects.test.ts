import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  signUpWithEmailPassword,
  resendConfirmationEmail,
  sendPasswordResetEmail,
  getAppBaseUrl,
} from '../lib/auth';
import { supabase } from '../lib/supabase';
import {
  PENDING_INVITE_STORAGE_KEY,
  persistPendingInviteFromRedirect,
} from '../services/invitationService';

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      resend: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      updateUser: vi.fn(),
      signOut: vi.fn(),
      exchangeCodeForSession: vi.fn(),
      getSession: vi.fn(),
      getUser: vi.fn(),
    },
  },
}));

describe('Auth Redirect URLs & Flow Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves an invite token carried in an email verification redirect', () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('window', {
      location: { origin: 'https://kept.example' },
      sessionStorage: {
        setItem: (key: string, value: string) => stored.set(key, value),
      },
    });

    expect(persistPendingInviteFromRedirect('/join?token=secure-invite-token')).toBe(
      'secure-invite-token'
    );
    expect(stored.get(PENDING_INVITE_STORAGE_KEY)).toBe('secure-invite-token');
    expect(
      persistPendingInviteFromRedirect('https://untrusted.example/join?token=other-token')
    ).toBeNull();
  });

  describe('Redirect URL Configuration', () => {
    it('sets emailRedirectTo targeting /auth/callback for signup', async () => {
      vi.mocked(supabase!.auth.signUp).mockResolvedValueOnce({
        data: {
          user: { id: 'u1', email: 'test@example.com', identities: [{ id: '1' }] } as any,
          session: null,
        },
        error: null,
      });

      await signUpWithEmailPassword('test@example.com', 'strongpassword123', 'Test User');

      expect(supabase?.auth.signUp).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'test@example.com',
          options: expect.objectContaining({
            emailRedirectTo: `${getAppBaseUrl()}/auth/callback`,
          }),
        })
      );
    });

    it('sets emailRedirectTo targeting /auth/callback for resend confirmation', async () => {
      vi.mocked(supabase!.auth.resend).mockResolvedValueOnce({
        data: {} as any,
        error: null,
      });

      await resendConfirmationEmail('test@example.com');

      expect(supabase?.auth.resend).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'signup',
          email: 'test@example.com',
          options: expect.objectContaining({
            emailRedirectTo: `${getAppBaseUrl()}/auth/callback`,
          }),
        })
      );
    });

    it('sets redirectTo targeting /reset-password for password recovery', async () => {
      vi.mocked(supabase!.auth.resetPasswordForEmail).mockResolvedValueOnce({
        data: {} as any,
        error: null,
      });

      await sendPasswordResetEmail('test@example.com');

      expect(supabase?.auth.resetPasswordForEmail).toHaveBeenCalledWith(
        'test@example.com',
        expect.objectContaining({
          redirectTo: `${getAppBaseUrl()}/reset-password`,
        })
      );
    });

    it('uses current localhost or Vercel Preview origin for signup invite redirects', async () => {
      const origins = ['http://localhost:5173', 'https://kept-git-preview-team.vercel.app'];

      for (const origin of origins) {
        const stored = new Map<string, string>([
          [PENDING_INVITE_STORAGE_KEY, 'raw-stage-token-123'],
        ]);
        vi.stubGlobal('window', {
          location: { origin },
          sessionStorage: {
            getItem: (key: string) => stored.get(key) ?? null,
          },
        });
        vi.mocked(supabase!.auth.signUp).mockResolvedValueOnce({
          data: {
            user: { id: 'u2', email: 'member@example.com', identities: [{ id: '2' }] } as any,
            session: null,
          },
          error: null,
        });

        await signUpWithEmailPassword('member@example.com', 'strongpassword123', 'Member');

        expect(supabase?.auth.signUp).toHaveBeenLastCalledWith(
          expect.objectContaining({
            options: expect.objectContaining({
              emailRedirectTo: `${origin}/auth/callback?redirect=${encodeURIComponent(
                '/join?token=raw-stage-token-123'
              )}`,
            }),
          })
        );
      }
    });
  });
});

