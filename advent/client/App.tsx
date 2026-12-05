import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Calendar,
  CheckCircle2,
  Gift,
  Lock,
  LogOut,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api';
import { ChallengeModal } from './components/ChallengeModal';
import { LeaderboardView } from './components/LeaderboardView';
import { GroupSantaView } from './components/GroupSantaView';
import { TelegramPanel } from './components/TelegramPanel';
import type {
  AdventCalendarDTO,
  CalendarDoorDTO,
  GroupMemberDTO,
  GroupSummaryDTO,
  LeaderboardEntryDTO,
  TelegramStatusDTO,
  UserDTO,
} from '../shared/types';

type Tab = 'calendar' | 'leaderboard' | 'santa' | 'telegram';

const DEMO_ACCOUNTS = [
  { name: 'Alice Frost (Admin)', email: 'alice@northpole.demo', emoji: '🎄' },
  { name: 'Bob Evergreen', email: 'bob@northpole.demo', emoji: '🦌' },
  { name: 'Charlie Snow', email: 'charlie@northpole.demo', emoji: '⛄' },
  { name: 'Diana Holly', email: 'diana@northpole.demo', emoji: '🎁' },
  { name: 'Eve Starlight', email: 'eve@northpole.demo', emoji: '⭐' },
];

export function App() {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [telegramLinkCode, setTelegramLinkCode] = useState('');
  const [authChecked, setAuthChecked] = useState(false);

  // Auth form state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [avatarEmoji, setAvatarEmoji] = useState('🎅');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // App state
  const [tab, setTab] = useState<Tab>('calendar');
  const [groups, setGroups] = useState<GroupSummaryDTO[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<number | null>(null);
  const [calendar, setCalendar] = useState<AdventCalendarDTO | null>(null);
  const [doors, setDoors] = useState<CalendarDoorDTO[]>([]);
  const [members, setMembers] = useState<GroupMemberDTO[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDTO[]>([]);
  const [telegram, setTelegram] = useState<TelegramStatusDTO | null>(null);

  const [selectedChallengeId, setSelectedChallengeId] = useState<number | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? groups[0] ?? null,
    [groups, activeGroupId]
  );

  const loadGroupData = useCallback(async (groupId: number) => {
    const [calRes, memRes, lbRes, tgRes] = await Promise.all([
      api.getCalendar(groupId),
      api.getMembers(groupId),
      api.getLeaderboard(groupId),
      api.getTelegramStatus(groupId),
    ]);
    setCalendar(calRes.calendar);
    setDoors(calRes.doors);
    setMembers(memRes.members);
    setLeaderboard(lbRes.leaderboard);
    setTelegram(tgRes.telegram);
  }, []);

  const bootstrapSession = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    try {
      const me = await api.getMe();
      setUser(me.user);
      setTelegramLinkCode(me.telegramLinkCode);
      const grpRes = await api.getGroups();
      setGroups(grpRes.groups);
      if (grpRes.groups.length > 0) {
        const nextId = grpRes.groups[0].id;
        setActiveGroupId(nextId);
        await loadGroupData(nextId);
      }
    } catch {
      setStoredToken(null);
      setUser(null);
    } finally {
      setAuthChecked(true);
    }
  }, [loadGroupData]);

  useEffect(() => {
    void bootstrapSession();
  }, [bootstrapSession]);

  const refreshAll = useCallback(async () => {
    const grpRes = await api.getGroups();
    setGroups(grpRes.groups);
    const targetId =
      grpRes.groups.find((g) => g.id === activeGroupId)?.id ?? grpRes.groups[0]?.id ?? null;
    setActiveGroupId(targetId);
    if (targetId) {
      await loadGroupData(targetId);
    }
  }, [activeGroupId, loadGroupData]);

  const handleGroupSwitch = async (nextId: number) => {
    setActiveGroupId(nextId);
    setSelectedChallengeId(null);
    await loadGroupData(nextId);
  };

  const completeAuthSuccess = async (res: {
    token: string;
    user: UserDTO;
    telegramLinkCode: string;
  }) => {
    setStoredToken(res.token);
    setUser(res.user);
    setTelegramLinkCode(res.telegramLinkCode);
    setAuthError(null);
    const grpRes = await api.getGroups();
    setGroups(grpRes.groups);
    if (grpRes.groups.length > 0) {
      setActiveGroupId(grpRes.groups[0].id);
      await loadGroupData(grpRes.groups[0].id);
    } else {
      setCalendar(null);
      setDoors([]);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res =
        authMode === 'login'
          ? await api.login(email, password)
          : await api.register(name, email, password, avatarEmoji);
      await completeAuthSuccess(res);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDemoLogin = async (demoEmail: string) => {
    setAuthBusy(true);
    setAuthError(null);
    setSelectedChallengeId(null);
    try {
      const res = await api.demoLogin(demoEmail);
      await completeAuthSuccess(res);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setStoredToken(null);
    setUser(null);
    setGroups([]);
    setActiveGroupId(null);
    setCalendar(null);
    setDoors([]);
  };

  const unlockedCount = useMemo(() => doors.filter((d) => !d.isLocked).length, [doors]);
  const completedCount = useMemo(
    () => doors.filter((d) => d.isCompletedByMe).length,
    [doors]
  );
  const todayDoor = useMemo(
    () => doors.find((d) => d.isToday) ?? doors.filter((d) => !d.isLocked).slice(-1)[0] ?? null,
    [doors]
  );

  if (!authChecked) {
    return (
      <div className="app-shell" style={{ textAlign: 'center', paddingTop: 80 }}>
        <div style={{ fontSize: '2.4rem' }}>🎄</div>
        <p>Preparing the Secret Santa Workshop...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="app-shell">
        <div className="auth-wrapper cream-card">
          <div style={{ textAlign: 'center', marginBottom: 18 }}>
            <div style={{ fontSize: '2.5rem' }}>🎄🎁</div>
            <h1 style={{ margin: '6px 0 4px', color: '#0e3424', fontSize: '1.85rem' }}>
              Secret Santa Advent Calendar
            </h1>
            <p style={{ margin: 0, color: '#465249', fontSize: '0.92rem' }}>
              Daily social challenges, anonymous guessing games, points &amp; Telegram bot integration.
            </p>
          </div>

          {authError && <div className="alert alert-error">{authError}</div>}

          <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            <button
              type="button"
              className={`btn ${authMode === 'login' ? 'btn-primary' : 'btn-cream'}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setAuthMode('login')}
            >
              Sign In
            </button>
            <button
              type="button"
              className={`btn ${authMode === 'register' ? 'btn-primary' : 'btn-cream'}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setAuthMode('register')}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} style={{ display: 'grid', gap: 10 }}>
            {authMode === 'register' && (
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input"
                  placeholder="Your Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
                <select
                  className="input"
                  style={{ width: 88 }}
                  value={avatarEmoji}
                  onChange={(e) => setAvatarEmoji(e.target.value)}
                >
                  <option value="🎅">🎅</option>
                  <option value="🎄">🎄</option>
                  <option value="🦌">🦌</option>
                  <option value="⛄">⛄</option>
                  <option value="🎁">🎁</option>
                  <option value="⭐">⭐</option>
                </select>
              </div>
            )}
            <input
              className="input"
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              className="input"
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center' }} disabled={authBusy}>
              {authBusy ? 'Please wait...' : authMode === 'login' ? 'Enter Workshop' : 'Register & Enter'}
            </button>
          </form>

          <hr style={{ border: 0, borderTop: '1px solid #e7dec8', margin: '20px 0 14px' }} />

          <div>
            <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0e3424' }}>
              Quick Demo Crew Login (Group: North Pole Crew 2026)
            </div>
            <div style={{ fontSize: '0.78rem', color: '#6b766d', marginTop: 2 }}>
              Try submitting as one elf, switching to another to vote, and revealing as Alice (Admin).
            </div>
            <div className="demo-grid">
              {DEMO_ACCOUNTS.map((d) => (
                <button
                  key={d.email}
                  type="button"
                  className="demo-chip"
                  disabled={authBusy}
                  onClick={() => handleDemoLogin(d.email)}
                >
                  {d.emoji} {d.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="top-header">
        <div className="brand">
          <div className="brand-badge">🎄</div>
          <div>
            <h1>Secret Santa Advent</h1>
            <p>
              Signed in as {user.avatarEmoji} {user.name}
              {activeGroup ? ` • ${activeGroup.name}` : ''}
            </p>
          </div>
        </div>

        <div className="header-controls">
          {groups.length > 0 && (
            <select
              className="select-pill"
              value={activeGroup?.id ?? ''}
              onChange={(e) => void handleGroupSwitch(Number(e.target.value))}
              aria-label="Select Secret Santa group"
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  🎁 {g.name}
                </option>
              ))}
            </select>
          )}

          {user.email.endsWith('@northpole.demo') && (
            <select
              className="select-pill"
              value={user.email}
              onChange={(e) => void handleDemoLogin(e.target.value)}
              aria-label="Switch demo participant"
              title="Quick-switch demo elf to test multi-user submissions and voting"
            >
              {DEMO_ACCOUNTS.map((d) => (
                <option key={d.email} value={d.email}>
                  {d.emoji} Switch: {d.name}
                </option>
              ))}
            </select>
          )}

          <button className="btn btn-ghost" onClick={handleLogout}>
            <LogOut size={15} /> Sign Out
          </button>
        </div>
      </header>

      {!activeGroup ? (
        <div className="cream-card">
          <h2 style={{ marginTop: 0, color: '#0e3424' }}>Welcome, {user.name}!</h2>
          <p>Join an existing Secret Santa group (e.g. <code>SANTA26</code>) or create a new one below.</p>
          <JoinOrCreateCard onDone={refreshAll} />
        </div>
      ) : (
        <>
          <nav className="nav-tabs">
            <button
              className={`nav-tab ${tab === 'calendar' ? 'active' : ''}`}
              onClick={() => setTab('calendar')}
            >
              <Calendar size={16} /> Advent Calendar
            </button>
            <button
              className={`nav-tab ${tab === 'leaderboard' ? 'active' : ''}`}
              onClick={() => setTab('leaderboard')}
            >
              <Trophy size={16} /> Leaderboard
            </button>
            <button
              className={`nav-tab ${tab === 'santa' ? 'active' : ''}`}
              onClick={() => setTab('santa')}
            >
              <Users size={16} /> Secret Santa &amp; Group
            </button>
            <button
              className={`nav-tab ${tab === 'telegram' ? 'active' : ''}`}
              onClick={() => setTab('telegram')}
            >
              <Bot size={16} /> Telegram Bot
              {!telegram?.configured && (
                <span
                  style={{
                    fontSize: '0.7rem',
                    padding: '2px 6px',
                    borderRadius: 999,
                    background: '#f7d983',
                    color: '#092419',
                  }}
                >
                  Setup
                </span>
              )}
            </button>
          </nav>

          {bannerError && <div className="alert alert-error">{bannerError}</div>}

          {tab === 'calendar' && calendar && (
            <>
              <div className="calendar-hero">
                <div className="forest-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <h2 style={{ margin: 0, fontSize: '1.45rem' }}>{calendar.title}</h2>
                    <span className="category-pill">Server Date: {calendar.serverToday}</span>
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: '0.9rem', color: '#f2e4c7' }}>
                    {unlockedCount} of {calendar.totalDays} doors unlocked •{' '}
                    <strong>{completedCount}</strong> completed by you
                  </p>
                  <div className="progress-bar-track">
                    <div
                      className="progress-bar-fill"
                      style={{
                        width: `${Math.round((completedCount / Math.max(1, calendar.totalDays)) * 100)}%`,
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: '#f7d983' }}>
                    <span>Start: {calendar.startDate}</span>
                    <span>Exchange Day: {calendar.endDate}</span>
                  </div>
                </div>

                {todayDoor && (
                  <div className="spotlight-card">
                    <div>
                      <div style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', color: '#f7d983', letterSpacing: '0.06em' }}>
                        <Sparkles size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                        {todayDoor.isToday ? "Today's Active Door" : `Latest Unlocked: Day ${todayDoor.dayNumber}`}
                      </div>
                      <h3 style={{ margin: '6px 0 4px', fontSize: '1.22rem' }}>
                        Day {todayDoor.dayNumber}: {todayDoor.title}
                      </h3>
                      <div style={{ fontSize: '0.84rem', color: '#fbf3e2' }}>
                        {todayDoor.submissionCount} group submission(s) • +{todayDoor.pointsReward} pts
                      </div>
                    </div>
                    <button
                      className="btn btn-gold"
                      style={{ alignSelf: 'flex-start' }}
                      onClick={() => {
                        setBannerError(null);
                        setSelectedChallengeId(todayDoor.id);
                      }}
                    >
                      <Gift size={16} />
                      {todayDoor.isCompletedByMe ? 'View Challenge' : 'Open Door Now'}
                    </button>
                  </div>
                )}
              </div>

              <div className="advent-grid">
                {doors.map((door) => {
                  const stateClass = door.isLocked
                    ? 'locked'
                    : door.isCompletedByMe
                      ? 'completed'
                      : door.isToday
                        ? 'today'
                        : 'available';

                  return (
                    <button
                      key={door.id}
                      type="button"
                      className={`door-card ${stateClass}`}
                      onClick={() => {
                        if (door.isLocked) {
                          setBannerError(
                            `Door ${door.dayNumber} is sealed until ${door.scheduledDate}! (Validated on server)`
                          );
                          return;
                        }
                        setBannerError(null);
                        setSelectedChallengeId(door.id);
                      }}
                    >
                      <div className="door-top">
                        <span className="door-number">{door.dayNumber}</span>
                        {door.isLocked ? (
                          <span className="door-badge badge-locked">
                            <Lock size={11} style={{ verticalAlign: 'middle' }} /> Locked
                          </span>
                        ) : door.revealStatus === 'voting' ? (
                          <span className="door-badge badge-voting">Vote!</span>
                        ) : door.isCompletedByMe ? (
                          <span className="door-badge badge-done">
                            <CheckCircle2 size={11} style={{ verticalAlign: 'middle' }} /> Done
                          </span>
                        ) : door.isToday ? (
                          <span className="door-badge badge-today">Today</span>
                        ) : (
                          <span className="door-badge badge-today">Open</span>
                        )}
                      </div>

                      <div className="door-title">
                        {door.isLocked ? `Unlocks ${door.scheduledDate}` : door.title}
                      </div>

                      <div className="door-meta">
                        <span>
                          {door.category === 'anonymous_guess'
                            ? '🕵️ Mystery'
                            : door.category === 'group'
                              ? '🎄 Group'
                              : '🎁 Solo'}
                        </span>
                        {!door.isLocked && (
                          <span>{door.submissionCount} entries</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'leaderboard' && (
            <LeaderboardView
              entries={leaderboard}
              currentUserId={user.id}
              groupName={activeGroup.name}
            />
          )}

          {tab === 'santa' && (
            <GroupSantaView
              group={activeGroup}
              members={members}
              currentUserId={user.id}
              onRefresh={refreshAll}
            />
          )}

          {tab === 'telegram' && (
            <TelegramPanel
              group={activeGroup}
              telegram={telegram}
              telegramLinkCode={telegramLinkCode}
              onRefresh={refreshAll}
            />
          )}

          {selectedChallengeId !== null && (
            <ChallengeModal
              challengeId={selectedChallengeId}
              members={members}
              onClose={() => setSelectedChallengeId(null)}
              onUpdated={() => void refreshAll()}
            />
          )}
        </>
      )}
    </div>
  );
}

const JoinOrCreateCard: React.FC<{ onDone: () => Promise<void> }> = ({ onDone }) => {
  const [inviteCode, setInviteCode] = useState('SANTA26');
  const [groupName, setGroupName] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await api.joinGroup(inviteCode);
      await onDone();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed to join');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await api.createGroup(groupName);
      await onDone();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed to create');
    }
  };

  return (
    <div style={{ display: 'grid', gap: 14, maxWidth: 460 }}>
      {err && <div className="alert alert-error">{err}</div>}
      <form onSubmit={handleJoin} style={{ display: 'flex', gap: 8 }}>
        <input
          className="input"
          value={inviteCode}
          onChange={(e) => setInviteCode(e.target.value)}
          placeholder="Invite code (e.g. SANTA26)"
        />
        <button type="submit" className="btn btn-gold">
          Join Group
        </button>
      </form>
      <form onSubmit={handleCreate} style={{ display: 'flex', gap: 8 }}>
        <input
          className="input"
          value={groupName}
          onChange={(e) => setGroupName(e.target.value)}
          placeholder="Or create a new Secret Santa group"
        />
        <button type="submit" className="btn btn-primary">
          Create Group
        </button>
      </form>
    </div>
  );
};
