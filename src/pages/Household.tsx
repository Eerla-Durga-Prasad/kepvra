import React, { useState } from 'react';
import { Household, HouseholdInvitation, HouseholdMember } from '../sync/types';
import {
  Link as LinkIcon,
  Copy,
  Check,
  ShieldCheck,
  UserPlus,
  Pencil,
  MessageCircle,
  Trash2,
  Ban,
  Home as HomeIcon,
  Loader2,
  ArrowRight,
} from 'lucide-react';
import { EditProfileModal } from '../components/EditProfileModal';
import { syncEngine, SyncEngineStatus } from '../sync/syncEngine';
import type { RealtimeConnectionState } from '../sync/realtime';
import { getTruthfulSyncDisplay } from '../sync/syncStatusHelper';
import { invitationService } from '../services/invitationService';
import { cn } from '../lib/utils';

interface HouseholdProps {
  household?: Household | null;
  members: HouseholdMember[];
  currentMember?: HouseholdMember | null;
  currentAuthUserId?: string;
  onlineUserIds?: Set<string>;
  realtimeState?: RealtimeConnectionState;
  syncStatus?: SyncEngineStatus;
  invitations?: HouseholdInvitation[];
  onOpenInviteModal: () => void;
  onUpdateMember?: (updated: HouseholdMember) => Promise<void> | void;
  onRemoveMember?: (memberId: string) => Promise<{ success: boolean; error?: string }>;
  onRevokeInvitation?: (
    invitationId: string
  ) => Promise<{ success: boolean; error?: string }>;
  onInvitationCreated?: () => Promise<void> | void;
  onCreateHousehold?: (
    householdName: string,
    ownerName: string
  ) => Promise<{ success: boolean; error?: string }>;
  onJoinWithToken?: (token: string) => void;
}

export const HouseholdPage: React.FC<HouseholdProps> = ({
  household,
  members,
  currentMember,
  currentAuthUserId,
  onlineUserIds,
  realtimeState,
  syncStatus,
  invitations = [],
  onOpenInviteModal,
  onUpdateMember,
  onRemoveMember,
  onRevokeInvitation,
  onInvitationCreated,
  onCreateHousehold,
  onJoinWithToken,
}) => {
  const [copied, setCopied] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<HouseholdMember | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [revokingInvitationId, setRevokingInvitationId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [creatingInviteLink, setCreatingInviteLink] = useState(false);

  // Onboarding state when authenticated user belongs to no household yet
  const [newHouseholdName, setNewHouseholdName] = useState('');
  const [newOwnerName, setNewOwnerName] = useState(currentMember?.name || '');
  const [creatingHousehold, setCreatingHousehold] = useState(false);
  const [inviteInput, setInviteInput] = useState('');

  const activeUserId = currentAuthUserId || syncEngine.getCurrentUserId();

  const authenticatedMember = activeUserId
    ? members.find((m) => m.user_id === activeUserId)
    : null;

  const reliableCurrentMember =
    currentMember && activeUserId && currentMember.user_id === activeUserId
      ? members.find((m) => m.id === currentMember.id) || currentMember
      : null;

  const activeMember = authenticatedMember || reliableCurrentMember || null;
  const isOwner = activeMember?.role === 'Owner';
  const householdId = household?.id || activeMember?.household_id || members[0]?.household_id || '';
  const syncDisplay = getTruthfulSyncDisplay(syncStatus, realtimeState);

  const [inviteLink, setInviteLink] = useState<string>('');

  const handleCopyLink = async () => {
    if (!isOwner || !householdId || !activeUserId) return;
    let linkToCopy = inviteLink;
    setActionError(null);
    setCreatingInviteLink(true);
    try {
      if (!linkToCopy) {
        linkToCopy = await invitationService.getOrCreateActiveInviteLink(
          householdId,
          activeUserId
        );
        setInviteLink(linkToCopy);
        await onInvitationCreated?.();
      }
      await navigator.clipboard.writeText(linkToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Could not create or copy the invitation link.');
    } finally {
      setCreatingInviteLink(false);
    }
  };

  const buildWhatsAppShareUrl = (url: string) => {
    const label = household?.name ? `our "${household.name}" household` : 'our household';
    const text = `Join ${label} on KEPVRA to share groceries and meal plans together:\n${url}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  };

  const handleOpenEdit = (member: HouseholdMember) => {
    if (!activeMember) return;
    const isCurrentMember =
      member.id === activeMember.id ||
      (Boolean(activeUserId) && member.user_id === activeUserId);
    if (!isCurrentMember) return;
    setEditingMember(member);
    setIsEditModalOpen(true);
  };

  const handleSaveProfile = async (updated: HouseholdMember) => {
    if (onUpdateMember) {
      await onUpdateMember(updated);
    }
    setIsEditModalOpen(false);
  };

  const handleRemove = async (member: HouseholdMember) => {
    if (!onRemoveMember || !isOwner || member.user_id === activeUserId) return;
    if (!window.confirm(`Remove ${member.name} from this household?`)) return;
    setRemovingId(member.id);
    setActionError(null);
    try {
      const res = await onRemoveMember(member.id);
      if (!res.success && res.error) {
        setActionError(res.error);
      }
    } finally {
      setRemovingId(null);
    }
  };

  const handleRevokeInvitation = async (invitationId: string) => {
    if (!onRevokeInvitation) return;
    setRevokingInvitationId(invitationId);
    setActionError(null);
    try {
      const result = await onRevokeInvitation(invitationId);
      if (!result.success) setActionError(result.error || 'Could not revoke invitation.');
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Could not revoke invitation.');
    } finally {
      setRevokingInvitationId(null);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateHousehold || !newHouseholdName.trim()) return;
    setCreatingHousehold(true);
    setActionError(null);
    try {
      const res = await onCreateHousehold(
        newHouseholdName.trim(),
        newOwnerName.trim() || currentMember?.name || 'Household Owner'
      );
      if (!res.success && res.error) {
        setActionError(res.error);
      }
    } finally {
      setCreatingHousehold(false);
    }
  };

  const handleJoinTokenSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onJoinWithToken || !inviteInput.trim()) return;
    const raw = inviteInput.trim();
    let token = raw;
    try {
      if (raw.includes('token=')) {
        const parsed = new URL(raw.startsWith('http') ? raw : `https://placeholder.local${raw}`);
        token = parsed.searchParams.get('token') || raw;
      }
    } catch {
      token = raw;
    }
    onJoinWithToken(token.trim());
  };

  const pendingInvitations = invitations.filter(
    (inv) => inv.status === 'pending' && inv.expires_at > new Date().toISOString()
  );

  // Empty state when user does not belong to any household yet
  if (members.length === 0) {
    return (
      <div className="w-full max-w-3xl mx-auto px-4 sm:px-8 py-6 sm:py-8 animate-fadeIn box-border">
        <div className="pb-5 sm:pb-6 mb-6 sm:mb-8 border-b border-borderWarm">
          <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-medium tracking-tight text-ink-900">
            Household
          </h1>
          <p className="font-serif italic text-sm sm:text-base text-ink-600 mt-1.5">
            Simplify Home. Organize Life.
          </p>
        </div>

        {actionError && (
          <div className="mb-5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {actionError}
          </div>
        )}

        <div className="bg-white rounded-2xl border border-borderWarm p-6 sm:p-8 shadow-card space-y-6">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-terracotta-50 border border-terracotta-200 text-terracotta-600 flex items-center justify-center shrink-0">
              <HomeIcon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-serif text-xl sm:text-2xl font-medium text-ink-900">
                No household connected yet
              </h2>
              <p className="text-xs sm:text-sm text-ink-600 mt-1 leading-relaxed">
                Start your own household kitchen to invite family members, or paste an invitation link shared with you.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
            {/* Create Household */}
            <form
              onSubmit={handleCreateSubmit}
              className="p-4 sm:p-5 rounded-xl bg-cream-50 border border-borderWarm space-y-3"
            >
              <h3 className="font-serif text-lg font-medium text-ink-900">
                Create a Household
              </h3>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-600 mb-1">
                  Household Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Prasad Family Kitchen"
                  value={newHouseholdName}
                  onChange={(e) => setNewHouseholdName(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-borderWarm rounded-xl text-sm text-ink-900 focus:outline-none focus:border-terracotta-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-600 mb-1">
                  Your Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Durga Prasad"
                  value={newOwnerName}
                  onChange={(e) => setNewOwnerName(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-borderWarm rounded-xl text-sm text-ink-900 focus:outline-none focus:border-terracotta-500"
                />
              </div>
              <button
                type="submit"
                disabled={creatingHousehold || !newHouseholdName.trim()}
                className="w-full py-2.5 bg-terracotta-500 hover:bg-terracotta-600 disabled:opacity-50 text-white rounded-xl text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {creatingHousehold ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Creating...</span>
                  </>
                ) : (
                  <span>Create Household</span>
                )}
              </button>
            </form>

            {/* Join Existing via Link/Token */}
            <form
              onSubmit={handleJoinTokenSubmit}
              className="p-4 sm:p-5 rounded-xl bg-cream-50 border border-borderWarm space-y-3 flex flex-col justify-between"
            >
              <div className="space-y-3">
                <h3 className="font-serif text-lg font-medium text-ink-900">
                  Have an Invite Link?
                </h3>
                <p className="text-xs text-ink-600 leading-relaxed">
                  Paste the invitation URL or token you received via WhatsApp or email.
                </p>
                <input
                  type="text"
                  required
                  placeholder="Paste https://.../join?token=... or token"
                  value={inviteInput}
                  onChange={(e) => setInviteInput(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-borderWarm rounded-xl text-xs font-mono text-ink-900 focus:outline-none focus:border-terracotta-500"
                />
              </div>
              <button
                type="submit"
                disabled={!inviteInput.trim()}
                className="w-full py-2.5 bg-cream-200 hover:bg-cream-300 disabled:opacity-50 text-ink-900 rounded-xl text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>Review Invitation</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl mx-auto px-4 sm:px-8 py-6 sm:py-8 animate-fadeIn box-border">
      {/* Header */}
      <div className="pb-5 sm:pb-6 mb-6 sm:mb-8 border-b border-borderWarm">
        {/* Desktop Header */}
        <div className="hidden md:flex md:items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-medium tracking-tight text-ink-900 break-words">
              {household?.name || 'Household'}
            </h1>
            <p className="font-serif italic text-sm sm:text-base text-ink-600 mt-1.5 font-normal break-words">
              Simplify Home. Organize Life.
            </p>
          </div>

          {isOwner && (
            <button
              type="button"
              onClick={onOpenInviteModal}
              className="px-4 py-2.5 bg-terracotta-500 hover:bg-terracotta-600 active:bg-terracotta-700 text-white rounded-xl text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 shadow-subtle transition-colors cursor-pointer shrink-0"
            >
              <UserPlus className="w-4 h-4 stroke-[2]" />
              <span>+ Invite member</span>
            </button>
          )}
        </div>

        {/* Mobile Header */}
        <div className="md:hidden">
          <h1 className="font-serif text-3xl font-medium tracking-tight text-ink-900 break-words">
            {household?.name || 'Household'}
          </h1>
          <div className="flex items-center justify-between gap-3 mt-1.5">
            <p className="font-serif italic text-sm text-ink-600 leading-snug">
              Simplify Home.<br />Organize Life.
            </p>
            {isOwner && (
              <button
                type="button"
                onClick={onOpenInviteModal}
                className="px-3.5 py-2 bg-terracotta-500 hover:bg-terracotta-600 active:bg-terracotta-700 text-white rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 shadow-subtle transition-colors cursor-pointer shrink-0"
              >
                <UserPlus className="w-4 h-4 stroke-[2]" />
                <span>+ Invite member</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {actionError && (
        <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {actionError}
        </div>
      )}

      {/* Household Members Cards */}
      <div className="space-y-3.5 sm:space-y-6 mb-8 sm:mb-10">
        <div className="flex items-center justify-between gap-2.5 sm:gap-4 flex-wrap">
          <h2 className="font-serif text-xl sm:text-2xl font-normal text-ink-900 break-words">
            Family Members ({members.length})
          </h2>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 text-xs font-normal px-2.5 py-1 rounded-full border shrink-0',
              syncDisplay.pillBgClass,
              syncDisplay.pillTextClass
            )}
          >
            <span className={cn('w-2 h-2 rounded-full', syncDisplay.dotClass)} />
            <span>{syncDisplay.householdLabel}</span>
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-borderWarm shadow-card divide-y divide-borderWarm/60 overflow-hidden">
          {members.map((member) => {
            const isCurrent = Boolean(
              activeMember &&
                (member.id === activeMember.id ||
                  (Boolean(activeUserId) && member.user_id === activeUserId))
            );
            const isOnline = onlineUserIds ? onlineUserIds.has(member.user_id) : false;

            return (
              <React.Fragment key={member.id}>
                {/* Desktop layout row */}
                <div className="hidden md:flex items-center justify-between p-5 hover:bg-cream-50/70 transition-colors gap-3">
                  <div className="flex items-center gap-4 min-w-0 flex-1">
                    <div className="relative shrink-0">
                      {member.avatar_url ? (
                        <img
                          src={member.avatar_url}
                          alt={member.name}
                          className="w-12 h-12 rounded-full object-cover border-2 border-borderWarm"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-full bg-cream-200 border border-borderWarm flex items-center justify-center font-serif text-sm font-semibold text-ink-800">
                          {member.initials}
                        </div>
                      )}
                      {isOnline && (
                        <span
                          title="Online"
                          aria-label="Online"
                          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-blue-500 border-2 border-white"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-base text-ink-900 break-words">
                          {member.name}
                        </span>
                        {isCurrent && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-cream-200 text-ink-700 border border-borderWarm shrink-0">
                            You
                          </span>
                        )}
                        {member.role === 'Owner' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-botanical-50 text-botanical-800 border border-botanical-200 shrink-0">
                            <ShieldCheck className="w-3 h-3" />
                            Owner
                          </span>
                        )}
                        <span
                          className={cn(
                            'text-[11px] font-medium',
                            isOnline ? 'text-blue-700' : 'text-ink-400'
                          )}
                        >
                          • {isOnline ? 'Online' : 'Offline'}
                        </span>
                      </div>
                      <span className="text-xs text-ink-500 mt-0.5 block break-words leading-relaxed">
                        {member.role === 'Owner'
                          ? 'Household creator & primary manager'
                          : 'Collaborating family member'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isCurrent && (
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(member)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-terracotta-600 hover:text-terracotta-700 bg-terracotta-50 hover:bg-terracotta-100 border border-terracotta-200 rounded-lg transition-colors cursor-pointer"
                        title="Edit your profile"
                        aria-label="Edit Profile"
                      >
                        <Pencil className="w-3.5 h-3.5 stroke-[2]" />
                        <span>Edit</span>
                      </button>
                    )}
                    {isOwner && !isCurrent && member.role !== 'Owner' && onRemoveMember && (
                      <button
                        type="button"
                        onClick={() => handleRemove(member)}
                        disabled={removingId === member.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 border border-red-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        title="Remove member"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{removingId === member.id ? 'Removing...' : 'Remove'}</span>
                      </button>
                    )}
                    <span className="text-xs font-mono text-ink-600 bg-cream-100 px-2.5 py-1 rounded-md border border-borderWarm">
                      {member.role}
                    </span>
                  </div>
                </div>

                {/* Mobile layout card */}
                <div className="flex md:hidden items-center justify-between p-3.5 sm:p-4 gap-2.5 sm:gap-3 hover:bg-cream-50/70 transition-colors">
                  <div className="relative shrink-0">
                    {member.avatar_url ? (
                      <img
                        src={member.avatar_url}
                        alt={member.name}
                        className="w-11 h-11 rounded-full object-cover border border-borderWarm"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-full bg-cream-200 border border-borderWarm flex items-center justify-center font-serif text-sm font-semibold text-ink-800">
                        {member.initials}
                      </div>
                    )}
                    {isOnline && (
                      <span
                        title="Online"
                        aria-label="Online"
                        className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-blue-500 border-2 border-white"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 flex flex-col justify-center">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-sm text-ink-900 leading-snug truncate">
                        {member.name}
                      </span>
                      {isCurrent && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-[#EBE7DF] text-ink-700 shrink-0">
                          You
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-ink-500 leading-normal mt-0.5 break-words">
                      <span className={isOnline ? 'text-blue-700 font-medium' : 'text-ink-400'}>
                        {isOnline ? 'Online' : 'Offline'}
                      </span>
                      {' • '}
                      {member.role === 'Owner'
                        ? 'Household manager'
                        : 'Collaborating member'}
                    </p>
                  </div>

                  <div className="shrink-0 flex items-center justify-end gap-2">
                    {member.role === 'Owner' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-[#E8F5E9] text-[#2E7D32] border border-[#C8E6C9] shrink-0">
                        <ShieldCheck className="w-3.5 h-3.5 stroke-[2]" />
                        <span>Owner</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-3 py-1 rounded-lg text-xs font-normal text-ink-700 bg-[#F7F5F0] border border-[#E5E0D5] shrink-0">
                        {member.role}
                      </span>
                    )}

                    {isCurrent && (
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(member)}
                        className="w-9 h-9 min-w-[36px] min-h-[36px] rounded-full bg-white hover:bg-cream-50 active:bg-cream-100 border border-terracotta-300 text-terracotta-600 flex items-center justify-center transition-colors shadow-sm shrink-0 cursor-pointer"
                        title="Edit profile"
                        aria-label="Edit profile"
                      >
                        <Pencil className="w-4 h-4 stroke-[2]" />
                      </button>
                    )}

                    {isOwner && !isCurrent && member.role !== 'Owner' && onRemoveMember && (
                      <button
                        type="button"
                        onClick={() => handleRemove(member)}
                        disabled={removingId === member.id}
                        className="w-9 h-9 min-w-[36px] min-h-[36px] rounded-full bg-white hover:bg-red-50 border border-red-200 text-red-600 flex items-center justify-center transition-colors shadow-sm shrink-0 cursor-pointer disabled:opacity-50"
                        title="Remove member"
                        aria-label="Remove member"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Invite with link Section (Owner Only) */}
      {isOwner ? (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-borderWarm p-4 sm:p-6 shadow-card space-y-3.5">
            <div className="flex items-center gap-2.5">
              <LinkIcon className="w-5 h-5 text-terracotta-500 shrink-0" />
              <h3 className="font-serif text-xl sm:text-2xl font-medium text-ink-900">
                Invite with link
              </h3>
            </div>
            <p className="text-xs sm:text-sm text-ink-600 max-w-2xl font-normal leading-relaxed break-words">
              Share this private invitation link with your family members. Once signed in and accepted on their phone or tablet, their grocery edits and meal updates will sync in real time.
            </p>

            {/* Mobile buttons */}
            <div className="md:hidden pt-1 flex flex-col gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                disabled={creatingInviteLink}
                className="w-full py-3 bg-terracotta-500 hover:bg-terracotta-600 active:bg-terracotta-700 disabled:opacity-60 text-white rounded-xl text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-subtle"
              >
                {creatingInviteLink ? (
                  <>
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                    <span>Generating Invite Link...</span>
                  </>
                ) : copied ? (
                  <>
                    <Check className="w-4 h-4 shrink-0" />
                    <span>Link Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 shrink-0" />
                    <span>{inviteLink ? 'Copy invite link' : 'Generate Invite Link'}</span>
                  </>
                )}
              </button>
              {inviteLink && (
                <a
                  href={buildWhatsAppShareUrl(inviteLink)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 bg-botanical-600 hover:bg-botanical-700 text-white rounded-xl text-sm font-medium flex items-center justify-center gap-2 transition-colors shadow-subtle"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>Share on WhatsApp</span>
                </a>
              )}
            </div>

            {/* Desktop input + action buttons */}
            <div className="hidden md:flex items-stretch md:items-center gap-3 pt-2">
              <input
                type="text"
                readOnly
                value={inviteLink}
                className="w-full md:flex-1 min-w-0 px-3.5 py-2.5 bg-cream-50 border border-borderWarm rounded-xl text-xs sm:text-sm font-mono text-ink-800 focus:outline-none select-all"
              />
              <button
                type="button"
                onClick={handleCopyLink}
                disabled={creatingInviteLink}
                className="w-full md:w-auto shrink-0 whitespace-nowrap px-5 py-2.5 bg-terracotta-500 hover:bg-terracotta-600 disabled:opacity-60 text-white rounded-xl text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-subtle"
              >
                {creatingInviteLink ? (
                  <>
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                    <span>Generating...</span>
                  </>
                ) : copied ? (
                  <>
                    <Check className="w-4 h-4 shrink-0" />
                    <span>Link Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 shrink-0" />
                    <span>{inviteLink ? 'Copy Invite Link' : 'Generate Invite Link'}</span>
                  </>
                )}
              </button>
              {inviteLink && (
                <a
                  href={buildWhatsAppShareUrl(inviteLink)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 whitespace-nowrap px-4 py-2.5 bg-botanical-600 hover:bg-botanical-700 text-white rounded-xl text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors shadow-subtle"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>WhatsApp</span>
                </a>
              )}
            </div>
          </div>

          {pendingInvitations.length > 0 && onRevokeInvitation && (
            <div className="bg-white rounded-2xl border border-borderWarm p-4 sm:p-6 shadow-card space-y-3">
              <h3 className="font-serif text-lg sm:text-xl font-medium text-ink-900">
                Active Invitations ({pendingInvitations.length})
              </h3>
              <div className="divide-y divide-borderWarm/60">
                {pendingInvitations.slice(0, 8).map((inv) => (
                  <div
                    key={inv.id}
                    className="py-3 flex items-center justify-between gap-3 text-xs sm:text-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-ink-900 truncate">
                        {inv.invited_name || `${inv.role} Invitation`}
                      </p>
                      <p className="text-xs text-ink-500">
                        Role: {inv.role} • Uses: {inv.use_count ?? 0}/{inv.max_uses ?? 1} • Expires{' '}
                        {new Date(inv.expires_at).toLocaleDateString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRevokeInvitation(inv.id)}
                      disabled={revokingInvitationId === inv.id}
                      className="min-h-9 px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Revoke</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-borderWarm p-4 sm:p-6 shadow-card text-xs sm:text-sm text-ink-600">
          You are collaborating as a <strong>{activeMember?.role || 'Member'}</strong> in{' '}
          <strong>{household?.name || 'this household'}</strong>. Only the household Owner can invite or remove members.
        </div>
      )}

      {/* Profile Edit Modal */}
      <EditProfileModal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        member={editingMember}
        onSave={handleSaveProfile}
      />
    </div>
  );
};

export const HouseholdView = HouseholdPage;
export { HouseholdPage as Household };
