import React, { useState, useEffect } from 'react';
import {
  X,
  Copy,
  Check,
  Users,
  Mail,
  Link as LinkIcon,
  ShieldCheck,
  Sparkles,
  RefreshCw,
  MessageCircle,
  Ban,
} from 'lucide-react';
import { HouseholdInvitation, HouseholdMember } from '../sync/types';
import { invitationService } from '../services/invitationService';
import { syncEngine } from '../sync/syncEngine';

interface HouseholdModalProps {
  isOpen: boolean;
  onClose: () => void;
  members: HouseholdMember[];
  householdId?: string;
  householdName?: string;
  currentAuthUserId?: string;
  isOwner?: boolean;
  onlineUserIds?: Set<string>;
  invitations?: HouseholdInvitation[];
  onRevokeInvitation?: (
    invitationId: string
  ) => Promise<{ success: boolean; error?: string }>;
  onInvitationCreated?: () => Promise<void> | void;
  onAddMember?: (name: string, role: 'Owner' | 'Member') => void;
}

export const HouseholdModal: React.FC<HouseholdModalProps> = ({
  isOpen,
  onClose,
  members,
  householdId: propHouseholdId,
  householdName,
  currentAuthUserId,
  isOwner: propIsOwner,
  onlineUserIds,
  invitations = [],
  onRevokeInvitation,
  onInvitationCreated,
}) => {
  const [copied, setCopied] = useState(false);
  const [dedicatedCopied, setDedicatedCopied] = useState(false);
  const [activeInviteUrl, setActiveInviteUrl] = useState<string>('');
  const [loadingLink, setLoadingLink] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  // Invite member state
  const [inviteeName, setInviteeName] = useState('');
  const [expiresInDays, setExpiresInDays] = useState<number>(7);
  const [maxUses, setMaxUses] = useState<number>(1);
  const [generatingCustom, setGeneratingCustom] = useState(false);
  const [customInviteUrl, setCustomInviteUrl] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const activeUserId = currentAuthUserId || syncEngine.getCurrentUserId();
  const householdId = propHouseholdId || members[0]?.household_id || '';
  const currentUserMember = members.find((m) => m.user_id === activeUserId);
  const isOwner =
    propIsOwner !== undefined ? propIsOwner : currentUserMember?.role === 'Owner';

  // Load fresh active invitation link on modal open for owners only
  useEffect(() => {
    if (!isOpen || !isOwner || !householdId || !activeUserId) return;
    let isMounted = true;
    setLoadingLink(true);
    setLinkError(null);

    invitationService
      .getOrCreateActiveInviteLink(householdId, activeUserId)
      .then((link) => {
        if (isMounted) {
          setActiveInviteUrl(link);
          setLoadingLink(false);
          void onInvitationCreated?.();
        }
      })
      .catch((err: unknown) => {
        if (isMounted) {
          setLinkError(err instanceof Error ? err.message : 'Unable to generate invite link.');
          setActiveInviteUrl('');
          setLoadingLink(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen, isOwner, householdId, activeUserId]);

  if (!isOpen) return null;

  const buildWhatsAppUrl = (inviteUrl: string) => {
    const label = householdName ? `our "${householdName}" household` : 'our household';
    const text = `Join ${label} on KEPVRA so we can share grocery lists and meal plans together:\n${inviteUrl}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  };

  const handleCopyGeneralLink = async () => {
    let urlToCopy = activeInviteUrl;
    if (!urlToCopy && householdId && activeUserId) {
      try {
        urlToCopy = await invitationService.getOrCreateActiveInviteLink(householdId, activeUserId);
        setActiveInviteUrl(urlToCopy);
      } catch (err: unknown) {
        setLinkError(err instanceof Error ? err.message : 'Unable to create invitation link.');
        return;
      }
    }
    if (!urlToCopy) return;
    try {
      await navigator.clipboard.writeText(urlToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err: unknown) {
      setLinkError(err instanceof Error ? err.message : 'Could not copy the invitation link.');
    }
  };

  const handleGenerateCustomInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteeName.trim() || !isOwner || !householdId || !activeUserId) return;

    setGeneratingCustom(true);
    setLinkError(null);
    try {
      const result = await invitationService.createInvitation({
        householdId,
        inviterId: activeUserId,
        role: 'Member',
        expiresInDays,
        maxUses,
        invitedName: inviteeName.trim(),
      });

      setCustomInviteUrl(result.inviteUrl);
      await navigator.clipboard.writeText(result.inviteUrl);
      setDedicatedCopied(true);
      setTimeout(() => setDedicatedCopied(false), 2500);
      await onInvitationCreated?.();
    } catch (err: unknown) {
      setLinkError(err instanceof Error ? err.message : 'Failed to create invitation.');
    } finally {
      setGeneratingCustom(false);
    }
  };

  const handleRevoke = async (id: string) => {
    setRevokingId(id);
    setLinkError(null);
    try {
      if (onRevokeInvitation) {
        const result = await onRevokeInvitation(id);
        if (!result.success) {
          setLinkError(result.error || 'Could not revoke invitation.');
          return;
        }
      } else {
        const result = await invitationService.revokeInvitation(id);
        if (!result.success) {
          setLinkError(result.error || 'Could not revoke invitation.');
          return;
        }
        await onInvitationCreated?.();
      }
    } catch (err: unknown) {
      setLinkError(err instanceof Error ? err.message : 'Could not revoke invitation.');
    } finally {
      setRevokingId(null);
    }
  };

  const activePendingInvitations = invitations.filter(
    (inv) => inv.status === 'pending' && inv.expires_at > new Date().toISOString()
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-ink-900/40 backdrop-blur-[2px]" onClick={onClose} />

      <div className="relative w-full max-w-lg bg-cream-50 rounded-2xl border border-borderWarm shadow-float overflow-hidden z-10 flex flex-col max-h-[90vh] animate-fadeIn">
        {/* Header */}
        <div className="flex items-center justify-between p-5 sm:p-6 border-b border-borderWarm bg-white/70">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-cream-200 border border-borderWarm flex items-center justify-center text-ink-700 shrink-0">
              <Users className="w-5 h-5 text-terracotta-500" />
            </div>
            <div className="min-w-0">
              <h2 className="font-serif text-xl sm:text-2xl font-medium tracking-tight text-ink-900 truncate">
                {householdName || 'Household Members'}
              </h2>
              <p className="text-xs text-ink-500">
                Collaborative kitchen and grocery management
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-ink-400 hover:text-ink-700 hover:bg-cream-200 rounded-full transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-5">
          {/* Members list */}
          <div className="space-y-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-ink-600 block">
              Active Household ({members.length})
            </span>
            <div className="bg-white rounded-xl border border-borderWarm divide-y divide-borderWarm-subtle shadow-card">
              {members.map((member) => {
                const isOnline = onlineUserIds ? onlineUserIds.has(member.user_id) : false;
                const isSelf = member.user_id === activeUserId;
                return (
                  <div key={member.id} className="flex items-center justify-between p-3.5 gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative shrink-0">
                        {member.avatar_url ? (
                          <img
                            src={member.avatar_url}
                            alt={member.name}
                            className="w-9 h-9 rounded-full object-cover border border-borderWarm"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-terracotta-100 text-terracotta-700 flex items-center justify-center text-xs font-semibold font-serif">
                            {member.initials}
                          </div>
                        )}
                        {isOnline && (
                          <span
                            title="Online now"
                            aria-label="Online"
                            className="w-2.5 h-2.5 rounded-full bg-blue-500 border-2 border-white absolute -bottom-0.5 -right-0.5"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-ink-900 truncate">
                            {member.name}
                          </span>
                          {isSelf && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-terracotta-50 text-terracotta-700 border border-terracotta-200">
                              You
                            </span>
                          )}
                          {member.role === 'Owner' && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-botanical-50 text-botanical-700 border border-botanical-200">
                              <ShieldCheck className="w-3 h-3" />
                              Owner
                            </span>
                          )}
                        </div>
                        <span className={isOnline ? 'text-xs text-blue-700 font-medium' : 'text-xs text-ink-400'}>
                          {isOnline ? 'Online' : 'Offline'}
                        </span>
                      </div>
                    </div>
                    <span className="text-xs text-ink-500 font-mono shrink-0">{member.role}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {linkError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
              {linkError}
            </div>
          )}

          {!isOwner ? (
            <div className="p-4 bg-white rounded-xl border border-borderWarm text-xs text-ink-500 leading-relaxed">
              Only the household Owner can generate or revoke member invitations.
            </div>
          ) : (
            <>
              {/* Quick Invite Link */}
              <div className="bg-white rounded-xl border border-borderWarm p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <LinkIcon className="w-4 h-4 text-terracotta-500" />
                    <span className="text-xs font-semibold uppercase tracking-wider text-ink-800">
                      Private Invitation Link
                    </span>
                  </div>
                  <span className="text-[10px] text-ink-400 font-mono">Expires in 7 days</span>
                </div>
                <p className="text-xs text-ink-500">
                  Share this secure link so a family member can sign in and accept joining this household.
                </p>
                <div className="flex items-center gap-2 pt-1 flex-wrap sm:flex-nowrap">
                  <input
                    type="text"
                    readOnly
                    value={loadingLink ? 'Generating secure link...' : activeInviteUrl}
                    className="flex-1 min-w-0 w-full px-3 py-2 text-xs bg-cream-50 border border-borderWarm rounded-lg text-ink-700 font-mono select-all focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleCopyGeneralLink}
                      disabled={loadingLink || !activeInviteUrl}
                      className="min-h-9 px-3 py-2 bg-terracotta-500 hover:bg-terracotta-600 disabled:opacity-50 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shadow-subtle"
                    >
                      {copied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                    {activeInviteUrl && (
                      <a
                        href={buildWhatsAppUrl(activeInviteUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-9 px-2.5 py-2 bg-botanical-600 hover:bg-botanical-700 text-white rounded-lg text-xs font-medium flex items-center gap-1 transition-colors shadow-subtle"
                        title="Share via WhatsApp"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {/* Create Dedicated Invitation */}
              <form
                onSubmit={handleGenerateCustomInvite}
                className="bg-white rounded-xl border border-borderWarm p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-ink-800 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-terracotta-500" />
                    Invite Member with Options
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <input
                    type="text"
                    placeholder="Member name..."
                    value={inviteeName}
                    onChange={(e) => {
                      setInviteeName(e.target.value);
                      setCustomInviteUrl(null);
                    }}
                    className="w-full min-w-0 px-3 py-2 text-xs bg-cream-50 border border-borderWarm rounded-lg text-ink-900 focus:outline-none focus:border-terracotta-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={expiresInDays}
                    onChange={(e) => setExpiresInDays(Number(e.target.value))}
                    className="px-2.5 py-2 text-xs bg-cream-50 border border-borderWarm rounded-lg text-ink-800 focus:outline-none focus:border-terracotta-500"
                  >
                    <option value={1}>Expires in 24 hours</option>
                    <option value={7}>Expires in 7 days</option>
                    <option value={30}>Expires in 30 days</option>
                  </select>
                  <select
                    value={maxUses}
                    onChange={(e) => setMaxUses(Number(e.target.value))}
                    className="px-2.5 py-2 text-xs bg-cream-50 border border-borderWarm rounded-lg text-ink-800 focus:outline-none focus:border-terracotta-500"
                  >
                    <option value={1}>Single-use (1 person)</option>
                    <option value={5}>Multi-use (up to 5)</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={!inviteeName.trim() || generatingCustom || !householdId}
                  className="w-full py-2.5 bg-terracotta-500 hover:bg-terracotta-600 disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-subtle"
                >
                  {generatingCustom ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Creating invitation...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Create & Copy Invitation Link</span>
                    </>
                  )}
                </button>

                {customInviteUrl && (
                  <div className="p-3 bg-botanical-50 border border-botanical-200 rounded-lg text-xs space-y-2 animate-fadeIn">
                    <div className="flex items-center justify-between text-botanical-800 font-medium">
                      <span className="flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 text-botanical-600" />
                        Ready for {inviteeName} (Member)
                      </span>
                      {dedicatedCopied && (
                        <span className="text-[10px] bg-botanical-200/60 px-2 py-0.5 rounded text-botanical-800">
                          Copied
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        readOnly
                        value={customInviteUrl}
                        className="flex-1 min-w-[150px] px-2.5 py-1.5 text-[11px] bg-white border border-botanical-200 rounded font-mono text-ink-800 select-all"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(customInviteUrl);
                            setDedicatedCopied(true);
                            setTimeout(() => setDedicatedCopied(false), 2000);
                          } catch (err: unknown) {
                            setLinkError(err instanceof Error ? err.message : 'Could not copy the invitation link.');
                          }
                        }}
                        className="min-w-9 min-h-9 p-2 bg-botanical-600 hover:bg-botanical-700 text-white rounded cursor-pointer shrink-0"
                        title="Copy Link"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <a
                        href={buildWhatsAppUrl(customInviteUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 bg-botanical-700 hover:bg-botanical-800 text-white rounded shrink-0"
                        title="Share via WhatsApp"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                )}
              </form>

              {/* Pending Invitations list with Revoke */}
              {activePendingInvitations.length > 0 && (
                <div className="bg-white rounded-xl border border-borderWarm p-4 space-y-2.5">
                  <span className="text-xs font-semibold uppercase tracking-wider text-ink-700 block">
                    Pending Invitations ({activePendingInvitations.length})
                  </span>
                  <div className="divide-y divide-borderWarm-subtle">
                    {activePendingInvitations.slice(0, 6).map((inv) => (
                      <div
                        key={inv.id}
                        className="py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-ink-900 truncate">
                            {inv.invited_name || `${inv.role} Invitation`}
                          </p>
                          <p className="text-[11px] text-ink-500">
                            {inv.role} • Uses {inv.use_count ?? 0}/{inv.max_uses ?? 1} • Exp{' '}
                            {new Date(inv.expires_at).toLocaleDateString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRevoke(inv.id)}
                          disabled={revokingId === inv.id}
                          className="min-h-9 px-2.5 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                        >
                          <Ban className="w-3 h-3" />
                          <span>{revokingId === inv.id ? 'Revoking...' : 'Revoke'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
