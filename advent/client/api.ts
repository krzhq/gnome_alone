import type {
  AdventCalendarDTO,
  CalendarDoorDTO,
  ChallengeDetailDTO,
  GroupMemberDTO,
  GroupSummaryDTO,
  LeaderboardEntryDTO,
  TelegramStatusDTO,
  UserDTO,
} from '../shared/types';

const TOKEN_KEY = 'ss_advent_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  getMe: () => apiFetch<{ user: UserDTO; telegramLinkCode: string }>('/api/auth/me'),

  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: UserDTO; telegramLinkCode: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  register: (name: string, email: string, password: string, avatarEmoji: string) =>
    apiFetch<{ token: string; user: UserDTO; telegramLinkCode: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password, avatarEmoji }),
    }),

  demoLogin: (email: string) =>
    apiFetch<{ token: string; user: UserDTO; telegramLinkCode: string }>('/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getGroups: () => apiFetch<{ groups: GroupSummaryDTO[] }>('/api/groups'),

  createGroup: (name: string, startDate?: string, wishlist?: string) =>
    apiFetch<{ groupId: number; inviteCode: string }>('/api/groups', {
      method: 'POST',
      body: JSON.stringify({ name, startDate, wishlist }),
    }),

  joinGroup: (inviteCode: string, wishlist?: string) =>
    apiFetch<{ groupId: number; name: string }>('/api/groups/join', {
      method: 'POST',
      body: JSON.stringify({ inviteCode, wishlist }),
    }),

  getMembers: (groupId: number) =>
    apiFetch<{ members: GroupMemberDTO[] }>(`/api/groups/${groupId}/members`),

  updateWishlist: (groupId: number, wishlist: string) =>
    apiFetch<{ ok: boolean; wishlist: string }>(`/api/groups/${groupId}/wishlist`, {
      method: 'PATCH',
      body: JSON.stringify({ wishlist }),
    }),

  drawSanta: (groupId: number) =>
    apiFetch<{ ok: boolean }>(`/api/groups/${groupId}/draw`, { method: 'POST' }),

  getCalendar: (groupId: number) =>
    apiFetch<{ calendar: AdventCalendarDTO; doors: CalendarDoorDTO[] }>(
      `/api/groups/${groupId}/calendar`
    ),

  getChallenge: (challengeId: number) =>
    apiFetch<{ challenge: ChallengeDetailDTO }>(`/api/challenges/${challengeId}`),

  submitChallenge: (
    challengeId: number,
    payload: { answerText?: string | null; mediaUrl?: string | null }
  ) =>
    apiFetch<{ challenge: ChallengeDetailDTO; pointsAwarded: number }>(
      `/api/challenges/${challengeId}/submit`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  voteChallenge: (challengeId: number, guessedUserId: number) =>
    apiFetch<{ challenge: ChallengeDetailDTO }>(`/api/challenges/${challengeId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ guessedUserId }),
    }),

  revealChallenge: (challengeId: number) =>
    apiFetch<{ challenge: ChallengeDetailDTO; winnersCount: number }>(
      `/api/challenges/${challengeId}/reveal`,
      { method: 'POST' }
    ),

  getLeaderboard: (groupId: number) =>
    apiFetch<{ leaderboard: LeaderboardEntryDTO[] }>(`/api/groups/${groupId}/leaderboard`),

  uploadImage: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiFetch<{ url: string }>('/api/uploads', {
      method: 'POST',
      body: form,
    });
  },

  getTelegramStatus: (groupId: number) =>
    apiFetch<{ telegram: TelegramStatusDTO }>(`/api/groups/${groupId}/telegram`),

  linkTelegramGroup: (groupId: number, telegramChatId: string) =>
    apiFetch<{ ok: boolean; linkedGroupChatId: string | null }>(
      `/api/groups/${groupId}/telegram/link`,
      {
        method: 'POST',
        body: JSON.stringify({ telegramChatId }),
      }
    ),

  notifyTodayTelegram: (groupId: number) =>
    apiFetch<{ ok: boolean; configured: boolean }>(
      `/api/groups/${groupId}/telegram/notify-today`,
      { method: 'POST' }
    ),
};
