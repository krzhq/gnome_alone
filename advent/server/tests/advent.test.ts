import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDatabase } from '../db.ts';
import { seedDatabaseIfEmpty } from '../seed.ts';
import { createApp } from '../app.ts';

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(): Promise<TestServer> {
  const db = createDatabase(':memory:');
  seedDatabaseIfEmpty(db);
  const app = createApp(db, { startBotPolling: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind test server');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function apiJson(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

test('Server-side date lock prevents opening or submitting future doors', async () => {
  const srv = await startTestServer();
  try {
    const login = await apiJson(srv.baseUrl, '/api/auth/demo-login', {
      method: 'POST',
      body: { email: 'alice@northpole.demo' },
    });
    assert.equal(login.status, 200);
    const token = String(login.data.token);

    const cal = await apiJson(srv.baseUrl, '/api/groups/1/calendar', { token });
    assert.equal(cal.status, 200);
    const doors = cal.data.doors as Array<{ id: number; dayNumber: number; isLocked: boolean }>;
    assert.equal(doors.length, 24);

    const futureDoor = doors.find((d) => d.dayNumber === 6);
    assert.ok(futureDoor);
    assert.equal(futureDoor.isLocked, true);

    const getFuture = await apiJson(srv.baseUrl, `/api/challenges/${futureDoor.id}`, { token });
    assert.equal(getFuture.status, 403);

    const submitFuture = await apiJson(srv.baseUrl, `/api/challenges/${futureDoor.id}/submit`, {
      method: 'POST',
      token,
      body: { answerText: 'Trying to cheat future door!' },
    });
    assert.equal(submitFuture.status, 403);
  } finally {
    await srv.close();
  }
});

test('Individual submission awards +5 points once and blocks duplicates', async () => {
  const srv = await startTestServer();
  try {
    const alice = await apiJson(srv.baseUrl, '/api/auth/demo-login', {
      method: 'POST',
      body: { email: 'alice@northpole.demo' },
    });
    const token = String(alice.data.token);

    const cal = await apiJson(srv.baseUrl, '/api/groups/1/calendar', { token });
    const doors = cal.data.doors as Array<{ id: number; dayNumber: number }>;
    const day5 = doors.find((d) => d.dayNumber === 5)!;

    const first = await apiJson(srv.baseUrl, `/api/challenges/${day5.id}/submit`, {
      method: 'POST',
      token,
      body: { answerText: 'Me wrapping gifts at 2 AM' },
    });
    assert.equal(first.status, 201);
    assert.equal(first.data.pointsAwarded, 5);

    const duplicate = await apiJson(srv.baseUrl, `/api/challenges/${day5.id}/submit`, {
      method: 'POST',
      token,
      body: { answerText: 'Second attempt' },
    });
    assert.equal(duplicate.status, 409);

    const lb = await apiJson(srv.baseUrl, '/api/groups/1/leaderboard', { token });
    const entries = lb.data.leaderboard as Array<{ userId: number; totalPoints: number }>;
    const aliceEntry = entries.find((e) => e.userId === (alice.data.user as { id: number }).id)!;
    assert.equal(aliceEntry.totalPoints, 5);
  } finally {
    await srv.close();
  }
});

test('Full anonymous guessing flow hides author before reveal, prevents self/duplicate votes, and awards +10 pts on reveal', async () => {
  const srv = await startTestServer();
  try {
    const loginUser = async (email: string) => {
      const r = await apiJson(srv.baseUrl, '/api/auth/demo-login', {
        method: 'POST',
        body: { email },
      });
      return {
        token: String(r.data.token),
        id: (r.data.user as { id: number }).id,
      };
    };

    const alice = await loginUser('alice@northpole.demo'); // Admin
    const bob = await loginUser('bob@northpole.demo');
    const charlie = await loginUser('charlie@northpole.demo');

    const cal = await apiJson(srv.baseUrl, '/api/groups/1/calendar', { token: alice.token });
    const doors = cal.data.doors as Array<{ id: number; dayNumber: number }>;
    const day4 = doors.find((d) => d.dayNumber === 4)!; // Fresh anonymous_guess door

    // 1. Bob submits anonymously
    const subRes = await apiJson(srv.baseUrl, `/api/challenges/${day4.id}/submit`, {
      method: 'POST',
      token: bob.token,
      body: { answerText: 'I secretly ate all the gingerbread cookies!' },
    });
    assert.equal(subRes.status, 201);

    // 2. Alice inspects Day 4 -> Bob's identity MUST NOT be exposed
    const viewBefore = await apiJson(srv.baseUrl, `/api/challenges/${day4.id}`, {
      token: alice.token,
    });
    assert.equal(viewBefore.status, 200);
    const chBefore = viewBefore.data.challenge as {
      revealStatus: string;
      correctAuthor: unknown;
      submissions: Array<{ author: unknown; isAnonymous: boolean }>;
    };
    assert.equal(chBefore.revealStatus, 'voting');
    assert.equal(chBefore.correctAuthor, null);
    assert.equal(chBefore.submissions[0].isAnonymous, true);
    assert.equal(chBefore.submissions[0].author, null);

    // 3. Bob cannot vote on his own anonymous submission
    const selfVote = await apiJson(srv.baseUrl, `/api/challenges/${day4.id}/vote`, {
      method: 'POST',
      token: bob.token,
      body: { guessedUserId: alice.id },
    });
    assert.equal(selfVote.status, 403);

    // 4. Alice guesses Bob (correct!) and Charlie guesses Alice (wrong)
    const aliceVote = await apiJson(srv.baseUrl, `/api/challenges/${day4.id}/vote`, {
      method: 'POST',
      token: alice.token,
      body: { guessedUserId: bob.id },
    });
    assert.equal(aliceVote.status, 201);

    // Duplicate vote blocked
    const aliceDupVote = await apiJson(srv.baseUrl, `/api/challenges/${day4.id}/vote`, {
      method: 'POST',
      token: alice.token,
      body: { guessedUserId: charlie.id },
    });
    assert.equal(aliceDupVote.status, 409);

    const charlieVote = await apiJson(srv.baseUrl, `/api/challenges/${day4.id}/vote`, {
      method: 'POST',
      token: charlie.token,
      body: { guessedUserId: alice.id },
    });
    assert.equal(charlieVote.status, 201);

    // 5. Non-admin (Charlie) cannot reveal
    const badReveal = await apiJson(srv.baseUrl, `/api/challenges/${day4.id}/reveal`, {
      method: 'POST',
      token: charlie.token,
    });
    assert.equal(badReveal.status, 403);

    // 6. Admin (Alice) reveals -> 1 winner (Alice) gets +10 pts, Bob's identity now visible
    const reveal = await apiJson(srv.baseUrl, `/api/challenges/${day4.id}/reveal`, {
      method: 'POST',
      token: alice.token,
    });
    assert.equal(reveal.status, 200);
    assert.equal(reveal.data.winnersCount, 1);

    const chAfter = reveal.data.challenge as {
      revealStatus: string;
      correctAuthor: { id: number; name: string } | null;
      submissions: Array<{ author: { id: number } | null }>;
    };
    assert.equal(chAfter.revealStatus, 'revealed');
    assert.equal(chAfter.correctAuthor?.id, bob.id);
    assert.equal(chAfter.submissions[0].author?.id, bob.id);

    // Verify Alice's +10 points
    const lb = await apiJson(srv.baseUrl, '/api/groups/1/leaderboard', { token: alice.token });
    const entries = lb.data.leaderboard as Array<{ userId: number; totalPoints: number }>;
    assert.equal(entries.find((e) => e.userId === alice.id)?.totalPoints, 10);
    assert.equal(entries.find((e) => e.userId === charlie.id)?.totalPoints, 0);
  } finally {
    await srv.close();
  }
});

test('Group membership & Telegram unconfigured honesty checks', async () => {
  const srv = await startTestServer();
  try {
    const reg = await apiJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: 'Outsider', email: 'outsider@example.com', password: 'secret' },
    });
    assert.equal(reg.status, 201);
    const outsiderToken = String(reg.data.token);

    // Outsider cannot read group 1 calendar
    const forbidden = await apiJson(srv.baseUrl, '/api/groups/1/calendar', {
      token: outsiderToken,
    });
    assert.equal(forbidden.status, 403);

    // Admin checks Telegram status -> explicitly unconfigured without token
    const alice = await apiJson(srv.baseUrl, '/api/auth/demo-login', {
      method: 'POST',
      body: { email: 'alice@northpole.demo' },
    });
    const tg = await apiJson(srv.baseUrl, '/api/groups/1/telegram', {
      token: String(alice.data.token),
    });
    assert.equal(tg.status, 200);
    assert.equal((tg.data.telegram as { configured: boolean }).configured, false);
  } finally {
    await srv.close();
  }
});

test('Telegram webhook /start, /linkgroup, and /submit update DB and award points', async () => {
  const srv = await startTestServer();
  try {
    const alice = await apiJson(srv.baseUrl, '/api/auth/demo-login', {
      method: 'POST',
      body: { email: 'alice@northpole.demo' },
    });
    const token = String(alice.data.token);
    const linkCode = String(alice.data.telegramLinkCode);

    // 1. /start links Alice's Telegram user ID
    const startHook = await apiJson(srv.baseUrl, '/api/telegram/webhook', {
      method: 'POST',
      body: {
        update_id: 1001,
        message: {
          message_id: 1,
          from: { id: 998877, username: 'alice_tg' },
          chat: { id: 998877, type: 'private' },
          text: `/start ${linkCode}`,
        },
      },
    });
    assert.equal(startHook.status, 200);

    // 2. /linkgroup links group chat ID
    const linkGroupHook = await apiJson(srv.baseUrl, '/api/telegram/webhook', {
      method: 'POST',
      body: {
        update_id: 1002,
        message: {
          message_id: 2,
          from: { id: 998877, username: 'alice_tg' },
          chat: { id: -100555666, type: 'group' },
          text: '/linkgroup SANTA26',
        },
      },
    });
    assert.equal(linkGroupHook.status, 200);

    // 3. /submit submits to latest unlocked door (Day 5) and awards +5 points
    const submitHook = await apiJson(srv.baseUrl, '/api/telegram/webhook', {
      method: 'POST',
      body: {
        update_id: 1003,
        message: {
          message_id: 3,
          from: { id: 998877, username: 'alice_tg' },
          chat: { id: 998877, type: 'private' },
          text: '/submit Submitted straight from Telegram!',
        },
      },
    });
    assert.equal(submitHook.status, 200);

    const tgStatus = await apiJson(srv.baseUrl, '/api/groups/1/telegram', { token });
    const tg = tgStatus.data.telegram as {
      linkedGroupChatId: string | null;
      userTelegramLinked: boolean;
    };
    assert.equal(tg.linkedGroupChatId, '-100555666');
    assert.equal(tg.userTelegramLinked, true);

    const lb = await apiJson(srv.baseUrl, '/api/groups/1/leaderboard', { token });
    const entries = lb.data.leaderboard as Array<{ userId: number; totalPoints: number }>;
    assert.equal(
      entries.find((e) => e.userId === (alice.data.user as { id: number }).id)?.totalPoints,
      5
    );
  } finally {
    await srv.close();
  }
});
