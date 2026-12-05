import type { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { getServerDateISO } from '../db.ts';

export interface TelegramConfig {
  token: string;
  botUsername: string | null;
  mode: 'polling' | 'webhook' | 'unconfigured';
  webhookSecret: string | null;
  appUrl: string;
}

export function getTelegramConfig(): TelegramConfig {
  const token = (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const botUsername = (process.env.TELEGRAM_BOT_USERNAME ?? '').trim() || null;
  const rawMode = (process.env.TELEGRAM_MODE ?? 'polling').trim().toLowerCase();
  const webhookSecret = (process.env.TELEGRAM_WEBHOOK_SECRET ?? '').trim() || null;
  const appUrl = (process.env.APP_URL ?? 'http://localhost:5173').trim();

  if (!token) {
    return {
      token: '',
      botUsername,
      mode: 'unconfigured',
      webhookSecret,
      appUrl,
    };
  }

  const mode = rawMode === 'webhook' ? 'webhook' : 'polling';
  return {
    token,
    botUsername,
    mode,
    webhookSecret,
    appUrl,
  };
}

export class TelegramBotService {
  private db: DatabaseSync;
  private uploadsDir: string;
  private pollingActive = false;
  private pollingOffset = 0;
  private schedulerTimer: NodeJS.Timeout | null = null;

  constructor(db: DatabaseSync, uploadsDir: string) {
    this.db = db;
    this.uploadsDir = uploadsDir;
  }

  isConfigured(): boolean {
    return getTelegramConfig().mode !== 'unconfigured';
  }

  private logEvent(
    groupId: number | null,
    direction: 'outbound' | 'inbound',
    eventType: string,
    payload: unknown,
    status: 'sent' | 'skipped_unconfigured' | 'error' | 'received',
    errorMessage: string | null = null
  ): void {
    this.db
      .prepare(
        `INSERT INTO telegram_logs (group_id, direction, event_type, payload_json, status, error_message)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(groupId, direction, eventType, JSON.stringify(payload), status, errorMessage);
  }

  private async callTelegramApi(
    method: string,
    body: Record<string, unknown> | FormData
  ): Promise<{ ok: boolean; result?: unknown; description?: string }> {
    const cfg = getTelegramConfig();
    if (!cfg.token) {
      return { ok: false, description: 'TELEGRAM_BOT_TOKEN is not configured' };
    }

    const url = `https://api.telegram.org/bot${cfg.token}/${method}`;
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    const res = await fetch(url, {
      method: 'POST',
      headers: isForm ? undefined : { 'Content-Type': 'application/json' },
      body: isForm ? body : JSON.stringify(body),
    });

    const data = (await res.json()) as {
      ok: boolean;
      result?: unknown;
      description?: string;
    };
    return data;
  }

  async sendMessage(
    groupId: number | null,
    chatId: string | null,
    eventType: string,
    text: string,
    replyMarkup?: unknown
  ): Promise<{ delivered: boolean; reason?: string; messageId?: string }> {
    const cfg = getTelegramConfig();
    const payload = { chatId, text, hasButtons: Boolean(replyMarkup) };

    if (!cfg.token) {
      this.logEvent(
        groupId,
        'outbound',
        eventType,
        payload,
        'skipped_unconfigured',
        'TELEGRAM_BOT_TOKEN is not set in environment.'
      );
      return { delivered: false, reason: 'TELEGRAM_BOT_TOKEN is not configured' };
    }

    if (!chatId) {
      this.logEvent(
        groupId,
        'outbound',
        eventType,
        payload,
        'skipped_unconfigured',
        'No Telegram chat_id linked to target group/user.'
      );
      return { delivered: false, reason: 'Target Telegram chat is not linked' };
    }

    try {
      const apiRes = await this.callTelegramApi('sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });

      if (!apiRes.ok) {
        this.logEvent(
          groupId,
          'outbound',
          eventType,
          payload,
          'error',
          apiRes.description ?? 'Telegram API error'
        );
        return { delivered: false, reason: apiRes.description };
      }

      const msgId = String(
        (apiRes.result as { message_id?: number } | undefined)?.message_id ?? ''
      );
      this.logEvent(groupId, 'outbound', eventType, { ...payload, messageId: msgId }, 'sent');
      return { delivered: true, messageId: msgId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      this.logEvent(groupId, 'outbound', eventType, payload, 'error', msg);
      return { delivered: false, reason: msg };
    }
  }

  async sendPhotoOrMessage(
    groupId: number | null,
    chatId: string | null,
    eventType: string,
    caption: string,
    mediaUrl: string | null,
    replyMarkup?: unknown
  ): Promise<{ delivered: boolean; reason?: string; messageId?: string }> {
    if (!mediaUrl) {
      return this.sendMessage(groupId, chatId, eventType, caption, replyMarkup);
    }

    const cfg = getTelegramConfig();
    if (!cfg.token || !chatId) {
      return this.sendMessage(
        groupId,
        chatId,
        eventType,
        `${caption}\n[Media: ${mediaUrl}]`,
        replyMarkup
      );
    }

    try {
      let apiRes: { ok: boolean; result?: unknown; description?: string };
      if (mediaUrl.startsWith('/uploads/')) {
        const fileName = path.basename(mediaUrl);
        const filePath = path.join(this.uploadsDir, fileName);
        if (fs.existsSync(filePath)) {
          const form = new FormData();
          form.append('chat_id', chatId);
          form.append('caption', caption);
          form.append('parse_mode', 'HTML');
          if (replyMarkup) {
            form.append('reply_markup', JSON.stringify(replyMarkup));
          }
          const bytes = fs.readFileSync(filePath);
          form.append('photo', new Blob([bytes]), fileName);
          apiRes = await this.callTelegramApi('sendPhoto', form);
        } else {
          return this.sendMessage(groupId, chatId, eventType, caption, replyMarkup);
        }
      } else {
        apiRes = await this.callTelegramApi('sendPhoto', {
          chat_id: chatId,
          photo: mediaUrl,
          caption,
          parse_mode: 'HTML',
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      }

      if (!apiRes.ok) {
        this.logEvent(
          groupId,
          'outbound',
          eventType,
          { chatId, caption, mediaUrl },
          'error',
          apiRes.description ?? 'sendPhoto failed'
        );
        return { delivered: false, reason: apiRes.description };
      }

      const msgId = String(
        (apiRes.result as { message_id?: number } | undefined)?.message_id ?? ''
      );
      this.logEvent(
        groupId,
        'outbound',
        eventType,
        { chatId, caption, mediaUrl, messageId: msgId },
        'sent'
      );
      return { delivered: true, messageId: msgId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      this.logEvent(groupId, 'outbound', eventType, { chatId, caption, mediaUrl }, 'error', msg);
      return { delivered: false, reason: msg };
    }
  }

  async publishDailyChallenge(groupId: number, challengeId: number): Promise<void> {
    const row = this.db
      .prepare(
        `SELECT c.day_number, c.title, c.description, c.category, c.scheduled_date, g.telegram_chat_id, g.name as group_name
         FROM challenges c
         JOIN advent_calendars ac ON ac.id = c.calendar_id
         JOIN groups g ON g.id = ac.group_id
         WHERE c.id = ? AND g.id = ?`
      )
      .get(challengeId, groupId) as
      | {
          day_number: number;
          title: string;
          description: string;
          category: string;
          scheduled_date: string;
          telegram_chat_id: string | null;
          group_name: string;
        }
      | undefined;

    if (!row) return;

    const categoryLabel =
      row.category === 'anonymous_guess'
        ? '🕵️ Anonymous Guessing'
        : row.category === 'group'
          ? '🎄 Group Activity'
          : '🎁 Individual Challenge';

    const text = [
      `<b>Day ${row.day_number} Unlocked — ${escapeHtml(row.group_name)}!</b>`,
      `<i>${categoryLabel}</i>`,
      '',
      `<b>${escapeHtml(row.title)}</b>`,
      escapeHtml(row.description),
      '',
      `Open the web app or reply with <code>/submit your answer</code> in DM with the bot!`,
    ].join('\n');

    await this.sendMessage(groupId, row.telegram_chat_id, 'daily_challenge_notification', text);
  }

  async sendIndividualChallengePrompt(
    groupId: number,
    targetUserId: number,
    challengeId: number
  ): Promise<{ delivered: boolean; reason?: string }> {
    const user = this.db
      .prepare('SELECT name, telegram_user_id FROM users WHERE id = ?')
      .get(targetUserId) as { name: string; telegram_user_id: string | null } | undefined;

    const challenge = this.db
      .prepare('SELECT day_number, title, instructions FROM challenges WHERE id = ?')
      .get(challengeId) as { day_number: number; title: string; instructions: string } | undefined;

    if (!user || !challenge) {
      return { delivered: false, reason: 'User or challenge not found' };
    }

    const text = [
      `🎄 <b>Secret Santa Advent — Day ${challenge.day_number}</b>`,
      `Hi ${escapeHtml(user.name)}! You have a challenge waiting:`,
      '',
      `<b>${escapeHtml(challenge.title)}</b>`,
      escapeHtml(challenge.instructions),
      '',
      `Reply here with <code>/submit your answer</code> or upload a photo with caption <code>/submit</code>.`,
    ].join('\n');

    return this.sendMessage(groupId, user.telegram_user_id, 'individual_challenge_prompt', text);
  }

  async publishAnonymousSubmission(
    groupId: number,
    challengeId: number,
    answerText: string | null,
    mediaUrl: string | null
  ): Promise<void> {
    const group = this.db
      .prepare('SELECT telegram_chat_id, name FROM groups WHERE id = ?')
      .get(groupId) as { telegram_chat_id: string | null; name: string } | undefined;

    const challenge = this.db
      .prepare('SELECT day_number, title FROM challenges WHERE id = ?')
      .get(challengeId) as { day_number: number; title: string } | undefined;

    if (!group || !challenge) return;

    const members = this.db
      .prepare(
        `SELECT u.id, u.name, u.avatar_emoji
         FROM group_members gm
         JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = ?
         ORDER BY u.name ASC`
      )
      .all(groupId) as Array<{ id: number; name: string; avatar_emoji: string }>;

    const inlineKeyboard = [];
    for (let i = 0; i < members.length; i += 2) {
      const rowButtons = members.slice(i, i + 2).map((m) => ({
        text: `${m.avatar_emoji} ${m.name}`,
        callback_data: `vote:${challengeId}:${m.id}`,
      }));
      inlineKeyboard.push(rowButtons);
    }

    // Notice: author identity is NEVER included here!
    const caption = [
      `🕵️ <b>Anonymous Submission — Day ${challenge.day_number}</b>`,
      `<b>${escapeHtml(challenge.title)}</b>`,
      '',
      answerText ? `“${escapeHtml(answerText)}”` : '📸 <i>Mystery media attached!</i>',
      '',
      `Who do you think sent this? Tap a button below to vote (+10 pts for correct guess)!`,
    ].join('\n');

    await this.sendPhotoOrMessage(
      groupId,
      group.telegram_chat_id,
      'anonymous_submission_published',
      caption,
      mediaUrl,
      { inline_keyboard: inlineKeyboard }
    );
  }

  async publishRevealResult(
    groupId: number,
    challengeId: number,
    authorName: string,
    authorEmoji: string,
    winnerNames: string[]
  ): Promise<void> {
    const group = this.db
      .prepare('SELECT telegram_chat_id FROM groups WHERE id = ?')
      .get(groupId) as { telegram_chat_id: string | null } | undefined;

    const challenge = this.db
      .prepare('SELECT day_number, title FROM challenges WHERE id = ?')
      .get(challengeId) as { day_number: number; title: string } | undefined;

    if (!group || !challenge) return;

    const winnersLine =
      winnerNames.length > 0
        ? `🏆 Correct guessers (+10 pts each): <b>${winnerNames.map(escapeHtml).join(', ')}</b>`
        : '😅 Nobody guessed correctly this round!';

    const text = [
      `🎉 <b>REVEAL — Day ${challenge.day_number}: ${escapeHtml(challenge.title)}</b>`,
      '',
      `The secret author was: ${authorEmoji} <b>${escapeHtml(authorName)}</b>!`,
      winnersLine,
    ].join('\n');

    await this.sendMessage(groupId, group.telegram_chat_id, 'challenge_revealed', text);
  }

  startPollingIfConfigured(
    onVoteCallback: (challengeId: number, telegramUserId: string, guessedUserId: number) => Promise<string>,
    onSubmitCommand: (
      telegramUserId: string,
      answerText: string | null,
      mediaUrl: string | null,
      telegramMessageId: string
    ) => Promise<string>
  ): void {
    const cfg = getTelegramConfig();
    if (cfg.mode !== 'polling' || this.pollingActive) return;

    this.pollingActive = true;
    const pollLoop = async () => {
      while (this.pollingActive) {
        try {
          const url = `https://api.telegram.org/bot${cfg.token}/getUpdates?timeout=25&offset=${this.pollingOffset}`;
          const res = await fetch(url);
          const data = (await res.json()) as {
            ok: boolean;
            result?: Array<TelegramUpdate>;
          };
          if (data.ok && Array.isArray(data.result)) {
            for (const update of data.result) {
              this.pollingOffset = Math.max(this.pollingOffset, update.update_id + 1);
              await this.handleUpdate(update, onVoteCallback, onSubmitCommand);
            }
          }
        } catch {
          await new Promise((r) => setTimeout(r, 4000));
        }
      }
    };
    void pollLoop();
  }

  startDailyScheduler(): void {
    if (this.schedulerTimer) return;
    // Check every 30 minutes if today's challenge hasn't been broadcast to linked groups yet
    const checkDaily = async () => {
      const cfg = getTelegramConfig();
      if (!cfg.token) return;
      const today = getServerDateISO();
      const targetHour = Number(process.env.DAILY_DIGEST_HOUR_UTC ?? '9');
      if (new Date().getUTCHours() < targetHour) return;

      const due = this.db
        .prepare(
          `SELECT c.id as challenge_id, g.id as group_id
           FROM challenges c
           JOIN advent_calendars ac ON ac.id = c.calendar_id
           JOIN groups g ON g.id = ac.group_id
           WHERE c.scheduled_date = ?
             AND ac.status = 'active'
             AND g.telegram_chat_id IS NOT NULL
             AND NOT EXISTS (
               SELECT 1 FROM telegram_logs tl
               WHERE tl.group_id = g.id
                 AND tl.event_type = 'daily_challenge_notification'
                 AND date(tl.created_at) = ?
             )`
        )
        .all(today, today) as Array<{ challenge_id: number; group_id: number }>;

      for (const item of due) {
        await this.publishDailyChallenge(item.group_id, item.challenge_id);
      }
    };

    this.schedulerTimer = setInterval(() => {
      void checkDaily();
    }, 30 * 60 * 1000);
    this.schedulerTimer.unref();
  }

  async handleUpdate(
    update: TelegramUpdate,
    onVoteCallback: (challengeId: number, telegramUserId: string, guessedUserId: number) => Promise<string>,
    onSubmitCommand: (
      telegramUserId: string,
      answerText: string | null,
      mediaUrl: string | null,
      telegramMessageId: string
    ) => Promise<string>
  ): Promise<void> {
    if (update.callback_query) {
      const cq = update.callback_query;
      const data = cq.data ?? '';
      const fromId = String(cq.from.id);
      if (data.startsWith('vote:')) {
        const [, chStr, guessStr] = data.split(':');
        const reply = await onVoteCallback(Number(chStr), fromId, Number(guessStr));
        await this.callTelegramApi('answerCallbackQuery', {
          callback_query_id: cq.id,
          text: reply,
          show_alert: true,
        });
      }
      return;
    }

    const msg = update.message;
    if (!msg || !msg.from) return;

    const fromId = String(msg.from.id);
    const chatId = String(msg.chat.id);
    const text = (msg.text ?? msg.caption ?? '').trim();

    this.logEvent(null, 'inbound', 'telegram_message', { fromId, chatId, text }, 'received');

    if (text.startsWith('/start')) {
      const code = text.split(/\s+/)[1]?.trim();
      if (!code) {
        await this.sendMessage(
          null,
          chatId,
          'start_help',
          '🎅 Welcome to Secret Santa Advent Bot!\nLink your account with <code>/start YOUR_LINK_CODE</code> (find your code in the web app).\nCommands:\n/today — view today’s challenge\n/submit &lt;answer&gt; — submit your answer\n/leaderboard — group scores'
        );
        return;
      }
      const user = this.db
        .prepare('SELECT id, name FROM users WHERE telegram_link_code = ?')
        .get(code) as { id: number; name: string } | undefined;

      if (!user) {
        await this.sendMessage(null, chatId, 'link_failed', '❌ Invalid link code. Check your profile in the web app.');
        return;
      }

      this.db
        .prepare('UPDATE users SET telegram_user_id = ?, telegram_username = ? WHERE id = ?')
        .run(fromId, msg.from.username ?? null, user.id);

      await this.sendMessage(
        null,
        chatId,
        'account_linked',
        `✅ Linked! Welcome, <b>${escapeHtml(user.name)}</b>. Use <code>/today</code> to see today’s Advent challenge.`
      );
      return;
    }

    if (text.startsWith('/linkgroup')) {
      const inviteCode = text.split(/\s+/)[1]?.trim().toUpperCase();
      if (!inviteCode) {
        await this.sendMessage(null, chatId, 'linkgroup_help', 'Usage: <code>/linkgroup INVITE_CODE</code>');
        return;
      }
      const group = this.db
        .prepare('SELECT id, name FROM groups WHERE invite_code = ?')
        .get(inviteCode) as { id: number; name: string } | undefined;

      if (!group) {
        await this.sendMessage(null, chatId, 'linkgroup_failed', '❌ Group invite code not found.');
        return;
      }

      this.db
        .prepare('UPDATE groups SET telegram_chat_id = ? WHERE id = ?')
        .run(chatId, group.id);

      await this.sendMessage(
        group.id,
        chatId,
        'group_linked',
        `🎄 Group chat linked to <b>${escapeHtml(group.name)}</b>! Daily Advent challenges and anonymous guessing rounds will appear here.`
      );
      return;
    }

    if (text.startsWith('/today')) {
      const user = this.db
        .prepare('SELECT id FROM users WHERE telegram_user_id = ?')
        .get(fromId) as { id: number } | undefined;
      if (!user) {
        await this.sendMessage(null, chatId, 'today_unlinked', 'Please link your account first with <code>/start YOUR_LINK_CODE</code>.');
        return;
      }
      const today = getServerDateISO();
      const ch = this.db
        .prepare(
          `SELECT c.day_number, c.title, c.instructions, c.category
           FROM challenges c
           JOIN advent_calendars ac ON ac.id = c.calendar_id
           JOIN group_members gm ON gm.group_id = ac.group_id
           WHERE gm.user_id = ? AND c.scheduled_date <= ?
           ORDER BY c.day_number DESC
           LIMIT 1`
        )
        .get(user.id, today) as
        | { day_number: number; title: string; instructions: string; category: string }
        | undefined;

      if (!ch) {
        await this.sendMessage(null, chatId, 'today_none', 'No active Advent challenge unlocked yet.');
        return;
      }

      await this.sendMessage(
        null,
        chatId,
        'today_info',
        `🎁 <b>Day ${ch.day_number}: ${escapeHtml(ch.title)}</b>\n${escapeHtml(ch.instructions)}\n\nReply with <code>/submit your answer</code>.`
      );
      return;
    }

    if (text.startsWith('/submit')) {
      const answer = text.replace(/^\/submit\s*/i, '').trim() || null;
      let mediaUrl: string | null = null;
      if (msg.photo && msg.photo.length > 0) {
        const largest = msg.photo[msg.photo.length - 1];
        const fileMeta = await this.callTelegramApi('getFile', { file_id: largest.file_id });
        const filePath = (fileMeta.result as { file_path?: string } | undefined)?.file_path;
        if (filePath) {
          const cfg = getTelegramConfig();
          mediaUrl = `https://api.telegram.org/file/bot${cfg.token}/${filePath}`;
        }
      }
      const resultMsg = await onSubmitCommand(fromId, answer, mediaUrl, String(msg.message_id));
      await this.sendMessage(null, chatId, 'submit_reply', escapeHtml(resultMsg));
      return;
    }

    if (text.startsWith('/leaderboard')) {
      const group = this.db
        .prepare('SELECT id, name FROM groups WHERE telegram_chat_id = ?')
        .get(chatId) as { id: number; name: string } | undefined;

      if (!group) {
        await this.sendMessage(null, chatId, 'leaderboard_unlinked', 'Link this chat first with <code>/linkgroup INVITE_CODE</code>.');
        return;
      }

      const rows = this.db
        .prepare(
          `SELECT u.name, u.avatar_emoji, COALESCE(SUM(up.points), 0) as pts
           FROM group_members gm
           JOIN users u ON u.id = gm.user_id
           LEFT JOIN user_points up ON up.user_id = u.id AND up.group_id = gm.group_id
           WHERE gm.group_id = ?
           GROUP BY u.id
           ORDER BY pts DESC, u.name ASC`
        )
        .all(group.id) as Array<{ name: string; avatar_emoji: string; pts: number }>;

      const lines = rows.map(
        (r, i) => `${i + 1}. ${r.avatar_emoji} <b>${escapeHtml(r.name)}</b> — ${r.pts} pts`
      );
      await this.sendMessage(
        group.id,
        chatId,
        'leaderboard',
        `🏆 <b>${escapeHtml(group.name)} Leaderboard</b>\n\n${lines.join('\n')}`
      );
    }
  }
}

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id: number; username?: string };
    chat: { id: number; type: string };
    text?: string;
    caption?: string;
    photo?: Array<{ file_id: string }>;
  };
  callback_query?: {
    id: string;
    from: { id: number; username?: string };
    data?: string;
  };
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}
