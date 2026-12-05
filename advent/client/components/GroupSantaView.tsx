import React, { useState } from 'react';
import { Gift, Plus, Shuffle, UserPlus, Users } from 'lucide-react';
import { api } from '../api';
import type { GroupMemberDTO, GroupSummaryDTO } from '../../shared/types';

interface Props {
  group: GroupSummaryDTO;
  members: GroupMemberDTO[];
  currentUserId: number;
  onRefresh: () => Promise<void>;
}

export const GroupSantaView: React.FC<Props> = ({
  group,
  members,
  currentUserId,
  onRefresh,
}) => {
  const myMember = members.find((m) => m.userId === currentUserId);
  const [wishlist, setWishlist] = useState(myMember?.wishlist ?? '');
  const [newGroupName, setNewGroupName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSaveWishlist = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      await api.updateWishlist(group.id, wishlist);
      setStatusMsg('Wishlist updated!');
      await onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to save wishlist');
    } finally {
      setBusy(false);
    }
  };

  const handleDrawSanta = async () => {
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      await api.drawSanta(group.id);
      setStatusMsg('Secret Santa pairings drawn!');
      await onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to draw Secret Santa');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.createGroup(newGroupName.trim());
      setNewGroupName('');
      setStatusMsg(`Created new group! Invite code: ${res.inviteCode}`);
      await onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to create group');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.joinGroup(joinCode.trim());
      setJoinCode('');
      setStatusMsg(`Joined "${res.name}"!`);
      await onRefresh();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to join group');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="two-col">
      <div className="cream-card">
        <h2 style={{ margin: '0 0 10px', color: '#0e3424', display: 'flex', alignItems: 'center', gap: 8 }}>
          <Gift size={22} color="#b0202e" /> Your Secret Santa Match
        </h2>

        {errMsg && <div className="alert alert-error">{errMsg}</div>}
        {statusMsg && <div className="alert alert-success">{statusMsg}</div>}

        {group.assignedRecipient ? (
          <div className="submission-box" style={{ marginTop: 8 }}>
            <div style={{ fontSize: '0.82rem', color: '#465249', fontWeight: 700, textTransform: 'uppercase' }}>
              You are Secret Santa for:
            </div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, margin: '6px 0', color: '#8f1622' }}>
              {group.assignedRecipient.avatarEmoji} {group.assignedRecipient.name}
            </div>
            <div style={{ fontSize: '0.9rem', color: '#38423b' }}>
              <strong>Wishlist:</strong>{' '}
              {group.assignedRecipient.wishlist || 'No wishlist added yet—watch their Advent clues!'}
            </div>
          </div>
        ) : (
          <div className="alert alert-warning">
            Secret Santa pairings haven’t been drawn yet for this group.
            {group.role === 'admin' && (
              <div style={{ marginTop: 10 }}>
                <button className="btn btn-primary" onClick={handleDrawSanta} disabled={busy}>
                  <Shuffle size={15} /> Draw Secret Santa Pairings
                </button>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSaveWishlist} style={{ marginTop: 18 }}>
          <label style={{ display: 'block', fontWeight: 700, marginBottom: 6, fontSize: '0.9rem' }}>
            Your Gift Wishlist
          </label>
          <textarea
            className="textarea"
            rows={2}
            value={wishlist}
            onChange={(e) => setWishlist(e.target.value)}
            placeholder="Coffee beans, cozy socks, puzzle books..."
          />
          <button
            type="submit"
            className="btn btn-cream"
            style={{ marginTop: 8, borderColor: '#cf992f' }}
            disabled={busy}
          >
            Save Wishlist
          </button>
        </form>

        <hr style={{ border: 0, borderTop: '1px solid #e7dec8', margin: '20px 0' }} />

        <h3 style={{ margin: '0 0 10px', fontSize: '1.05rem', color: '#0e3424' }}>
          Create or Join Another Group
        </h3>
        <form onSubmit={handleCreateGroup} style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input
            className="input"
            placeholder="New group name..."
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Plus size={15} /> Create
          </button>
        </form>
        <form onSubmit={handleJoinGroup} style={{ display: 'flex', gap: 8 }}>
          <input
            className="input"
            placeholder="Invite code (e.g. SANTA26)"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
          />
          <button type="submit" className="btn btn-gold" disabled={busy}>
            <UserPlus size={15} /> Join
          </button>
        </form>
      </div>

      <div className="cream-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ margin: 0, color: '#0e3424', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={22} color="#164934" /> Group Members ({members.length})
          </h2>
          <span className="category-pill">Invite: {group.inviteCode}</span>
        </div>

        {members.map((m) => (
          <div key={m.userId} className="submission-item">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>
                {m.avatarEmoji} {m.name}
                {m.userId === currentUserId && ' (You)'}
              </strong>
              <span className="category-pill">
                {m.role === 'admin' ? '👑 Admin' : 'Elf'}
              </span>
            </div>
            <div style={{ fontSize: '0.84rem', color: '#465249', marginTop: 4 }}>
              Wishlist: {m.wishlist || <em>Not set yet</em>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
