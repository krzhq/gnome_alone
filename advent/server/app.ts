import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getServerDateISO, hashPassword, verifyPassword } from './db.ts';
import { populateCalendarChallenges } from './seed.ts';
import {
  AppError,
  getChallengeDetail,
  getGroupCalendar,
  getLeaderboard,
  requireGroupMember,
  revealChallenge,
  submitChallengeAnswer,
  submitVote,
} from './services/adventService.ts';
import { getTelegramConfig, TelegramBotService, type TelegramUpdate } from './services/telegramBot.ts';
import type { GroupMemberDTO, GroupSummaryDTO, TelegramStatusDTO, UserDTO } from '../shared/types.ts';

interface AuthenticatedRequest extends Request {
  user?: {
    id: number;
    name: string;
    email: string;
    avatar_emoji: string;
    telegram_user_id: string | null;
    telegram_username: string | null;
    telegram_link_code: string | null;
  };
  sessionToken?: string;
}

function addDaysISO(baseISO: string, offsetDays: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d + offsetDays);
  return new Date(utc).toISOString().slice(0, 10);
}

function derangeIds(ids: number[]): number[] {
  if (ids.length < 2) {
    throw new AppError(400, 'At least 2 group members are required to draw Secret Santa.');
  }
  const shuffled = [...ids];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  // Ensure no fixed points (nobody draws themselves)
  for (let i = 0; i < shuffled.length; i++) {
    if (shuffled[i] === ids[i]) {
      const swapIdx = (i + 1) % shuffled.length;
      [shuffled[i], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[i]];
    }
  }
  return shuffled;
}

export function createApp(
  db: DatabaseSync,
  options: { uploadsDir?: string; staticDistDir?: string; startBotPolling?: boolean } = {}
) {
  const app = express();
  const uploadsDir = options.uploadsDir ?? path.resolve(process.cwd(), 'data', 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  const telegramBot = new TelegramBotService(db, uploadsDir);

  app.use(cors());
  app.use(express.json({ limit: '2mb' }));
  app.use('/uploads', express.static(uploadsDir));

  // Multer setup for meme/photo uploads
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  });
  const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
      if (allowed.includes(file.mimetype)) {
        cb(null, true);
      } else {
        cb(new AppError(400, 'Only PNG, JPEG, WEBP, or GIF images are allowed.') as unknown as Error);
      }
    },
  });

  // Telegram bot callbacks connecting bot commands to adventService
  const handleBotVote = async (
    challengeId: number,
    telegramUserId: string,
    guessedUserId: number
  ): Promise<string> => {
    const user = db
      .prepare('SELECT id FROM users WHERE telegram_user_id = ?')
      .get(telegramUserId) as { id: number } | undefined;
    if (!user) {
      return 'Link your Telegram account in the web app first (/start YOUR_LINK_CODE)!';
    }
    try {
      submitVote(db, { challengeId, voterId: user.id, guessedUserId });
      return 'Vote recorded! Wait for the reveal to earn +10 points.';
    } catch (err) {
      return err instanceof Error ? err.message : 'Unable to record vote.';
    }
  };

  const handleBotSubmit = async (
    telegramUserId: string,
    answerText: string | null,
    mediaUrl: string | null,
    telegramMessageId: string
  ): Promise<string> => {
    const user = db
      .prepare('SELECT id, name FROM users WHERE telegram_user_id = ?')
      .get(telegramUserId) as { id: number; name: string } | undefined;
    if (!user) {
      return 'Please link your account first with /start YOUR_LINK_CODE.';
    }
    const today = getServerDateISO();
    const ch = db
      .prepare(
        `SELECT c.id, c.day_number, c.title
         FROM challenges c
         JOIN advent_calendars ac ON ac.id = c.calendar_id
         JOIN group_members gm ON gm.group_id = ac.group_id
         WHERE gm.user_id = ? AND c.scheduled_date <= ?
         ORDER BY c.day_number DESC
         LIMIT 1`
      )
      .get(user.id, today) as { id: number; day_number: number; title: string } | undefined;

    if (!ch) {
      return 'No unlocked challenge found for your group.';
    }
    try {
      const res = await submitChallengeAnswer(db, telegramBot, {
        challengeId: ch.id,
        userId: user.id,
        answerText,
        mediaUrl,
        telegramMessageId,
      });
      return `Submitted for Day ${ch.day_number} (${ch.title})! +${res.pointsAwarded} pts.`;
    } catch (err) {
      return err instanceof Error ? err.message : 'Submission failed.';
    }
  };

  if (options.startBotPolling) {
    telegramBot.startPollingIfConfigured(handleBotVote, handleBotSubmit);
    telegramBot.startDailyScheduler();
  }

  // Auth middleware
  const requireAuth = (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
    if (!token) {
      return next(new AppError(401, 'Authentication required.'));
    }

    const row = db
      .prepare(
        `SELECT u.id, u.name, u.email, u.avatar_emoji, u.telegram_user_id,
                u.telegram_username, u.telegram_link_code, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`
      )
      .get(token) as
      | (NonNullable<AuthenticatedRequest['user']> & { expires_at: string })
      | undefined;

    if (!row || new Date(row.expires_at).getTime() < Date.now()) {
      return next(new AppError(401, 'Invalid or expired session.'));
    }

    req.user = {
      id: row.id,
      name: row.name,
      email: row.email,
      avatar_emoji: row.avatar_emoji,
      telegram_user_id: row.telegram_user_id,
      telegram_username: row.telegram_username,
      telegram_link_code: row.telegram_link_code,
    };
    req.sessionToken = token;
    next();
  };

  function createSession(userId: number): string {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
      token,
      userId,
      expiresAt
    );
    return token;
  }

  function toUserDTO(u: NonNullable<AuthenticatedRequest['user']>): UserDTO {
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      avatarEmoji: u.avatar_emoji,
      telegramUsername: u.telegram_username,
      telegramLinked: Boolean(u.telegram_user_id),
    };
  }

  // Health
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      serverDate: getServerDateISO(),
      telegramConfigured: telegramBot.isConfigured(),
    });
  });

  // Auth routes
  app.post('/api/auth/register', (req, res, next) => {
    try {
      const name = String(req.body?.name ?? '').trim();
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      const avatarEmoji = String(req.body?.avatarEmoji ?? '🎅').trim() || '🎅';

      if (!name || !email || password.length < 4) {
        throw new AppError(400, 'Name, valid email, and password (min 4 chars) are required.');
      }

      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) {
        throw new AppError(409, 'An account with this email already exists.');
      }

      const linkCode = 'LINK-' + crypto.randomBytes(3).toString('hex').toUpperCase();
      const result = db
        .prepare(
          `INSERT INTO users (name, email, password_hash, avatar_emoji, telegram_link_code)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(name, email, hashPassword(password), avatarEmoji, linkCode);

      const userId = Number(result.lastInsertRowid);
      const token = createSession(userId);
      res.status(201).json({
        token,
        user: {
          id: userId,
          name,
          email,
          avatarEmoji,
          telegramUsername: null,
          telegramLinked: false,
        } satisfies UserDTO,
        telegramLinkCode: linkCode,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', (req, res, next) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      const user = db
        .prepare('SELECT * FROM users WHERE email = ?')
        .get(email) as
        | (NonNullable<AuthenticatedRequest['user']> & { password_hash: string })
        | undefined;

      if (!user || !verifyPassword(password, user.password_hash)) {
        throw new AppError(401, 'Invalid email or password.');
      }

      const token = createSession(user.id);
      res.json({
        token,
        user: toUserDTO(user),
        telegramLinkCode: user.telegram_link_code,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/demo-login', (req, res, next) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      if (!email.endsWith('@northpole.demo')) {
        throw new AppError(403, 'Demo quick-login is restricted to seeded @northpole.demo accounts.');
      }
      const user = db
        .prepare('SELECT * FROM users WHERE email = ?')
        .get(email) as NonNullable<AuthenticatedRequest['user']> | undefined;

      if (!user) {
        throw new AppError(404, 'Demo user not found.');
      }

      const token = createSession(user.id);
      res.json({
        token,
        user: toUserDTO(user),
        telegramLinkCode: user.telegram_link_code,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.sessionToken) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      user: toUserDTO(req.user!),
      telegramLinkCode: req.user!.telegram_link_code,
    });
  });

  // Groups & Secret Santa
  app.get('/api/groups', requireAuth, (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const rows = db
      .prepare(
        `SELECT g.id, g.name, g.invite_code, g.telegram_chat_id, g.santa_drawn,
                gm.role, gm.assigned_recipient_id,
                (SELECT COUNT(*) FROM group_members gm2 WHERE gm2.group_id = g.id) as member_count
         FROM group_members gm
         JOIN groups g ON g.id = gm.group_id
         WHERE gm.user_id = ?
         ORDER BY g.id ASC`
      )
      .all(userId) as Array<{
      id: number;
      name: string;
      invite_code: string;
      telegram_chat_id: string | null;
      santa_drawn: number;
      role: 'admin' | 'member';
      assigned_recipient_id: number | null;
      member_count: number;
    }>;

    const groups: GroupSummaryDTO[] = rows.map((g) => {
      let assignedRecipient: GroupSummaryDTO['assignedRecipient'] = null;
      if (g.santa_drawn && g.assigned_recipient_id) {
        const rec = db
          .prepare(
            `SELECT u.id, u.name, u.avatar_emoji, gm.wishlist
             FROM users u
             JOIN group_members gm ON gm.user_id = u.id AND gm.group_id = ?
             WHERE u.id = ?`
          )
          .get(g.id, g.assigned_recipient_id) as
          | { id: number; name: string; avatar_emoji: string; wishlist: string }
          | undefined;
        if (rec) {
          assignedRecipient = {
            userId: rec.id,
            name: rec.name,
            avatarEmoji: rec.avatar_emoji,
            wishlist: rec.wishlist,
          };
        }
      }
      return {
        id: g.id,
        name: g.name,
        inviteCode: g.invite_code,
        role: g.role,
        telegramChatId: g.telegram_chat_id,
        santaDrawn: Boolean(g.santa_drawn),
        memberCount: g.member_count,
        assignedRecipient,
      };
    });

    res.json({ groups });
  });

  app.post('/api/groups', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const name = String(req.body?.name ?? '').trim();
      if (!name) {
        throw new AppError(400, 'Group name is required.');
      }
      const startDate = String(req.body?.startDate ?? getServerDateISO()).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
        throw new AppError(400, 'startDate must be YYYY-MM-DD.');
      }
      const totalDays = Math.min(24, Math.max(5, Number(req.body?.totalDays ?? 24)));
      const inviteCode = 'SANTA-' + crypto.randomBytes(3).toString('hex').toUpperCase();

      const groupRes = db
        .prepare('INSERT INTO groups (name, invite_code, owner_id) VALUES (?, ?, ?)')
        .run(name, inviteCode, req.user!.id);
      const groupId = Number(groupRes.lastInsertRowid);

      db.prepare(
        'INSERT INTO group_members (group_id, user_id, role, wishlist) VALUES (?, ?, ?, ?)'
      ).run(groupId, req.user!.id, 'admin', String(req.body?.wishlist ?? '').trim());

      const endDate = addDaysISO(startDate, totalDays - 1);
      const calRes = db
        .prepare(
          `INSERT INTO advent_calendars (group_id, title, start_date, end_date, total_days, status)
           VALUES (?, ?, ?, ?, ?, 'active')`
        )
        .run(groupId, `${name} Advent Calendar`, startDate, endDate, totalDays);
      populateCalendarChallenges(db, Number(calRes.lastInsertRowid), startDate, totalDays);

      res.status(201).json({ groupId, inviteCode });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/groups/join', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const inviteCode = String(req.body?.inviteCode ?? '').trim().toUpperCase();
      const wishlist = String(req.body?.wishlist ?? '').trim();
      const group = db
        .prepare('SELECT id, name FROM groups WHERE invite_code = ?')
        .get(inviteCode) as { id: number; name: string } | undefined;

      if (!group) {
        throw new AppError(404, 'No Secret Santa group found with that invite code.');
      }

      db.prepare(
        'INSERT OR IGNORE INTO group_members (group_id, user_id, role, wishlist) VALUES (?, ?, ?, ?)'
      ).run(group.id, req.user!.id, 'member', wishlist);

      res.json({ groupId: group.id, name: group.name });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/groups/:groupId/members', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const groupId = Number(req.params.groupId);
      requireGroupMember(db, groupId, req.user!.id);
      const rows = db
        .prepare(
          `SELECT u.id as user_id, u.name, u.avatar_emoji, gm.role, gm.wishlist,
                  (u.telegram_user_id IS NOT NULL) as telegram_linked
           FROM group_members gm
           JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ?
           ORDER BY gm.role ASC, u.name ASC`
        )
        .all(groupId) as Array<{
        user_id: number;
        name: string;
        avatar_emoji: string;
        role: 'admin' | 'member';
        wishlist: string;
        telegram_linked: number;
      }>;

      const members: GroupMemberDTO[] = rows.map((r) => ({
        userId: r.user_id,
        name: r.name,
        avatarEmoji: r.avatar_emoji,
        role: r.role,
        wishlist: r.wishlist,
        telegramLinked: Boolean(r.telegram_linked),
      }));

      res.json({ members });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/groups/:groupId/wishlist', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const groupId = Number(req.params.groupId);
      requireGroupMember(db, groupId, req.user!.id);
      const wishlist = String(req.body?.wishlist ?? '').trim();
      db.prepare('UPDATE group_members SET wishlist = ? WHERE group_id = ? AND user_id = ?').run(
        wishlist,
        groupId,
        req.user!.id
      );
      res.json({ ok: true, wishlist });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/groups/:groupId/draw', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const groupId = Number(req.params.groupId);
      const member = requireGroupMember(db, groupId, req.user!.id);
      if (member.role !== 'admin') {
        throw new AppError(403, 'Only group admins can run the Secret Santa draw.');
      }

      const members = db
        .prepare('SELECT user_id FROM group_members WHERE group_id = ?')
        .all(groupId) as Array<{ user_id: number }>;

      const ids = members.map((m) => m.user_id);
      const recipients = derangeIds(ids);

      const updateStmt = db.prepare(
        'UPDATE group_members SET assigned_recipient_id = ? WHERE group_id = ? AND user_id = ?'
      );
      for (let i = 0; i < ids.length; i++) {
        updateStmt.run(recipients[i], groupId, ids[i]);
      }
      db.prepare('UPDATE groups SET santa_drawn = 1 WHERE id = ?').run(groupId);

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Advent Calendar & Challenge endpoints
  app.get('/api/groups/:groupId/calendar', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const groupId = Number(req.params.groupId);
      const data = getGroupCalendar(db, groupId, req.user!.id);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/challenges/:challengeId', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const challengeId = Number(req.params.challengeId);
      const detail = getChallengeDetail(db, challengeId, req.user!.id);
      res.json({ challenge: detail });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/challenges/:challengeId/submit',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const challengeId = Number(req.params.challengeId);
        const answerText =
          typeof req.body?.answerText === 'string' ? req.body.answerText : null;
        const mediaUrl = typeof req.body?.mediaUrl === 'string' ? req.body.mediaUrl : null;

        const result = await submitChallengeAnswer(db, telegramBot, {
          challengeId,
          userId: req.user!.id,
          answerText,
          mediaUrl,
        });
        res.status(201).json({
          challenge: result.detail,
          pointsAwarded: result.pointsAwarded,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/challenges/:challengeId/vote',
    requireAuth,
    (req: AuthenticatedRequest, res, next) => {
      try {
        const challengeId = Number(req.params.challengeId);
        const guessedUserId = Number(req.body?.guessedUserId);
        if (!Number.isInteger(guessedUserId) || guessedUserId <= 0) {
          throw new AppError(400, 'Please select a valid participant to vote for.');
        }

        const detail = submitVote(db, {
          challengeId,
          voterId: req.user!.id,
          guessedUserId,
        });
        res.status(201).json({ challenge: detail });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/challenges/:challengeId/reveal',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const challengeId = Number(req.params.challengeId);
        const result = await revealChallenge(db, telegramBot, {
          challengeId,
          actorId: req.user!.id,
        });
        res.json({
          challenge: result.detail,
          winnersCount: result.winnersCount,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.get(
    '/api/groups/:groupId/leaderboard',
    requireAuth,
    (req: AuthenticatedRequest, res, next) => {
      try {
        const groupId = Number(req.params.groupId);
        const leaderboard = getLeaderboard(db, groupId, req.user!.id);
        res.json({ leaderboard });
      } catch (err) {
        next(err);
      }
    }
  );

  // Media upload
  app.post(
    '/api/uploads',
    requireAuth,
    upload.single('file'),
    (req: AuthenticatedRequest, res, next) => {
      try {
        if (!req.file) {
          throw new AppError(400, 'No image file provided.');
        }
        res.status(201).json({ url: `/uploads/${req.file.filename}` });
      } catch (err) {
        next(err);
      }
    }
  );

  // Telegram Status & Admin Actions
  app.get('/api/groups/:groupId/telegram', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const groupId = Number(req.params.groupId);
      requireGroupMember(db, groupId, req.user!.id);
      const cfg = getTelegramConfig();

      const group = db
        .prepare('SELECT telegram_chat_id FROM groups WHERE id = ?')
        .get(groupId) as { telegram_chat_id: string | null } | undefined;

      const logs = db
        .prepare(
          `SELECT id, direction, event_type, payload_json, status, error_message, created_at
           FROM telegram_logs
           WHERE group_id = ? OR group_id IS NULL
           ORDER BY id DESC
           LIMIT 15`
        )
        .all(groupId) as Array<{
        id: number;
        direction: 'outbound' | 'inbound';
        event_type: string;
        payload_json: string;
        status: string;
        error_message: string | null;
        created_at: string;
      }>;

      const status: TelegramStatusDTO = {
        configured: cfg.mode !== 'unconfigured',
        mode: cfg.mode,
        botUsername: cfg.botUsername,
        linkedGroupChatId: group?.telegram_chat_id ?? null,
        userTelegramLinked: Boolean(req.user!.telegram_user_id),
        recentLogs: logs.map((l) => ({
          id: l.id,
          direction: l.direction,
          eventType: l.event_type,
          status: l.status,
          summary: l.error_message ? `${l.event_type}: ${l.error_message}` : l.event_type,
          createdAt: l.created_at,
        })),
      };

      res.json({ telegram: status });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/groups/:groupId/telegram/link',
    requireAuth,
    (req: AuthenticatedRequest, res, next) => {
      try {
        const groupId = Number(req.params.groupId);
        const member = requireGroupMember(db, groupId, req.user!.id);
        if (member.role !== 'admin') {
          throw new AppError(403, 'Only group admins can update Telegram chat linking.');
        }
        const chatId = String(req.body?.telegramChatId ?? '').trim() || null;
        db.prepare('UPDATE groups SET telegram_chat_id = ? WHERE id = ?').run(chatId, groupId);
        res.json({ ok: true, linkedGroupChatId: chatId });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/groups/:groupId/telegram/notify-today',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const groupId = Number(req.params.groupId);
        const member = requireGroupMember(db, groupId, req.user!.id);
        if (member.role !== 'admin') {
          throw new AppError(403, 'Only group admins can send Telegram broadcasts.');
        }

        const today = getServerDateISO();
        const ch = db
          .prepare(
            `SELECT c.id
             FROM challenges c
             JOIN advent_calendars ac ON ac.id = c.calendar_id
             WHERE ac.group_id = ? AND c.scheduled_date <= ?
             ORDER BY c.day_number DESC
             LIMIT 1`
          )
          .get(groupId, today) as { id: number } | undefined;

        if (!ch) {
          throw new AppError(404, 'No unlocked challenge available to broadcast.');
        }

        await telegramBot.publishDailyChallenge(groupId, ch.id);
        res.json({
          ok: true,
          configured: telegramBot.isConfigured(),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/groups/:groupId/telegram/prompt-member',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const groupId = Number(req.params.groupId);
        const member = requireGroupMember(db, groupId, req.user!.id);
        if (member.role !== 'admin') {
          throw new AppError(403, 'Only group admins can prompt participants via Telegram.');
        }

        const targetUserId = Number(req.body?.targetUserId);
        const challengeId = Number(req.body?.challengeId);
        requireGroupMember(db, groupId, targetUserId);
        const result = await telegramBot.sendIndividualChallengePrompt(
          groupId,
          targetUserId,
          challengeId
        );
        res.json({ ok: result.delivered, reason: result.reason ?? null });
      } catch (err) {
        next(err);
      }
    }
  );

  // Telegram Webhook endpoint
  app.post('/api/telegram/webhook', async (req, res, next) => {
    try {
      const cfg = getTelegramConfig();
      if (cfg.webhookSecret) {
        const headerSecret = req.headers['x-telegram-bot-api-secret-token'];
        if (headerSecret !== cfg.webhookSecret) {
          throw new AppError(401, 'Invalid Telegram webhook secret.');
        }
      }
      await telegramBot.handleUpdate(req.body as TelegramUpdate, handleBotVote, handleBotSubmit);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Serve built frontend in production if present
  if (options.staticDistDir && fs.existsSync(options.staticDistDir)) {
    app.use(express.static(options.staticDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
        return next();
      }
      res.sendFile(path.join(options.staticDistDir!, 'index.html'));
    });
  }

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: msg });
  });

  return app;
}
