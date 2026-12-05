import type { DatabaseSync } from 'node:sqlite';
import { getServerDateISO } from '../db.ts';
import type {
  AdventCalendarDTO,
  CalendarDoorDTO,
  ChallengeCategory,
  ChallengeDetailDTO,
  ChallengeSubtype,
  LeaderboardEntryDTO,
  PointsReason,
  PublicSubmissionDTO,
  RevealStatus,
  SubmissionMode,
  VoteCandidateTallyDTO,
} from '../../shared/types.ts';
import type { TelegramBotService } from './telegramBot.ts';

export class AppError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function requireGroupMember(
  db: DatabaseSync,
  groupId: number,
  userId: number
): { role: 'admin' | 'member' } {
  const row = db
    .prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?')
    .get(groupId, userId) as { role: 'admin' | 'member' } | undefined;
  if (!row) {
    throw new AppError(403, 'You are not a member of this Secret Santa group.');
  }
  return row;
}

export function getChallengeGroupContext(db: DatabaseSync, challengeId: number) {
  const row = db
    .prepare(
      `SELECT c.*, ac.group_id, ac.start_date, ac.end_date, ac.status as calendar_status
       FROM challenges c
       JOIN advent_calendars ac ON ac.id = c.calendar_id
       WHERE c.id = ?`
    )
    .get(challengeId) as
    | {
        id: number;
        calendar_id: number;
        day_number: number;
        title: string;
        description: string;
        instructions: string;
        category: ChallengeCategory;
        subtype: ChallengeSubtype;
        scheduled_date: string;
        submission_mode: SubmissionMode;
        quiz_options_json: string | null;
        correct_option: string | null;
        points_reward: number;
        guess_points_reward: number;
        group_id: number;
        start_date: string;
        end_date: string;
        calendar_status: string;
      }
    | undefined;

  if (!row) {
    throw new AppError(404, 'Challenge not found.');
  }
  return row;
}

export function assertChallengeUnlocked(scheduledDate: string, serverToday = getServerDateISO()): void {
  if (scheduledDate > serverToday) {
    throw new AppError(
      403,
      `This door is locked until ${scheduledDate}. Current server date is ${serverToday}.`
    );
  }
}

export function getGroupCalendar(
  db: DatabaseSync,
  groupId: number,
  userId: number
): { calendar: AdventCalendarDTO; doors: CalendarDoorDTO[] } {
  requireGroupMember(db, groupId, userId);

  const cal = db
    .prepare('SELECT * FROM advent_calendars WHERE group_id = ?')
    .get(groupId) as
    | {
        id: number;
        group_id: number;
        title: string;
        start_date: string;
        end_date: string;
        total_days: number;
        status: 'active' | 'draft' | 'completed';
      }
    | undefined;

  if (!cal) {
    throw new AppError(404, 'Advent Calendar not found for this group.');
  }

  const serverToday = getServerDateISO();
  const rows = db
    .prepare(
      `SELECT c.id, c.day_number, c.title, c.category, c.subtype, c.scheduled_date,
              c.points_reward, c.guess_points_reward,
              COALESCE(cr.reveal_status, 'hidden') as reveal_status,
              (SELECT COUNT(*) FROM challenge_submissions cs WHERE cs.challenge_id = c.id) as submission_count,
              EXISTS(
                SELECT 1 FROM challenge_submissions cs
                WHERE cs.challenge_id = c.id AND cs.user_id = ?
              ) as completed_sub,
              EXISTS(
                SELECT 1 FROM challenge_votes cv
                WHERE cv.challenge_id = c.id AND cv.voter_id = ?
              ) as completed_vote
       FROM challenges c
       LEFT JOIN challenge_results cr ON cr.challenge_id = c.id
       WHERE c.calendar_id = ?
       ORDER BY c.day_number ASC`
    )
    .all(userId, userId, cal.id) as Array<{
    id: number;
    day_number: number;
    title: string;
    category: ChallengeCategory;
    subtype: ChallengeSubtype;
    scheduled_date: string;
    points_reward: number;
    guess_points_reward: number;
    reveal_status: RevealStatus;
    submission_count: number;
    completed_sub: number;
    completed_vote: number;
  }>;

  const doors: CalendarDoorDTO[] = rows.map((r) => {
    const isLocked = r.scheduled_date > serverToday;
    return {
      id: r.id,
      dayNumber: r.day_number,
      // Do not leak future challenge titles beyond locked placeholder if desired, or keep title minimal
      title: isLocked ? `Day ${r.day_number} Mystery` : r.title,
      category: r.category,
      subtype: r.subtype,
      scheduledDate: r.scheduled_date,
      isLocked,
      isToday: r.scheduled_date === serverToday,
      isCompletedByMe: Boolean(r.completed_sub) || Boolean(r.completed_vote),
      submissionCount: isLocked ? 0 : r.submission_count,
      revealStatus: isLocked ? 'hidden' : r.reveal_status,
      pointsReward: r.points_reward,
      guessPointsReward: r.guess_points_reward,
    };
  });

  return {
    calendar: {
      id: cal.id,
      groupId: cal.group_id,
      title: cal.title,
      startDate: cal.start_date,
      endDate: cal.end_date,
      totalDays: cal.total_days,
      status: cal.status,
      serverToday,
    },
    doors,
  };
}

export function getChallengeDetail(
  db: DatabaseSync,
  challengeId: number,
  userId: number
): ChallengeDetailDTO {
  const ctx = getChallengeGroupContext(db, challengeId);
  const member = requireGroupMember(db, ctx.group_id, userId);

  const serverToday = getServerDateISO();
  assertChallengeUnlocked(ctx.scheduled_date, serverToday);

  const resultRow = db
    .prepare(
      `SELECT cr.reveal_status, cr.correct_author_id, cr.featured_submission_id,
              u.name as author_name, u.avatar_emoji as author_emoji
       FROM challenge_results cr
       LEFT JOIN users u ON u.id = cr.correct_author_id
       WHERE cr.challenge_id = ?`
    )
    .get(challengeId) as
    | {
        reveal_status: RevealStatus;
        correct_author_id: number | null;
        featured_submission_id: number | null;
        author_name: string | null;
        author_emoji: string | null;
      }
    | undefined;

  const revealStatus: RevealStatus = resultRow?.reveal_status ?? 'hidden';
  const isRevealed = revealStatus === 'revealed';

  const rawSubmissions = db
    .prepare(
      `SELECT cs.id, cs.challenge_id, cs.user_id, cs.answer_text, cs.media_url,
              cs.is_anonymous, cs.submitted_at,
              u.name as user_name, u.avatar_emoji as user_emoji
       FROM challenge_submissions cs
       JOIN users u ON u.id = cs.user_id
       WHERE cs.challenge_id = ?
       ORDER BY cs.submitted_at ASC`
    )
    .all(challengeId) as Array<{
    id: number;
    challenge_id: number;
    user_id: number;
    answer_text: string | null;
    media_url: string | null;
    is_anonymous: number;
    submitted_at: string;
    user_name: string;
    user_emoji: string;
  }>;

  // CRITICAL: Strip author identity for anonymous submissions before reveal!
  const submissions: PublicSubmissionDTO[] = rawSubmissions.map((s) => {
    const canExposeAuthor = !s.is_anonymous || isRevealed;
    return {
      id: s.id,
      challengeId: s.challenge_id,
      answerText: s.answer_text,
      mediaUrl: s.media_url,
      isAnonymous: Boolean(s.is_anonymous),
      submittedAt: s.submitted_at,
      isMine: s.user_id === userId,
      author: canExposeAuthor
        ? { id: s.user_id, name: s.user_name, avatarEmoji: s.user_emoji }
        : null,
    };
  });

  const mySubmission = submissions.find((s) => s.isMine) ?? null;

  const myVoteRow = db
    .prepare(
      'SELECT submission_id, guessed_user_id FROM challenge_votes WHERE challenge_id = ? AND voter_id = ?'
    )
    .get(challengeId, userId) as
    | { submission_id: number | null; guessed_user_id: number }
    | undefined;

  const voteTallyRows = db
    .prepare(
      `SELECT cv.guessed_user_id, u.name, u.avatar_emoji, COUNT(*) as votes
       FROM challenge_votes cv
       JOIN users u ON u.id = cv.guessed_user_id
       WHERE cv.challenge_id = ?
       GROUP BY cv.guessed_user_id
       ORDER BY votes DESC, u.name ASC`
    )
    .all(challengeId) as Array<{
    guessed_user_id: number;
    name: string;
    avatar_emoji: string;
    votes: number;
  }>;

  const voteTally: VoteCandidateTallyDTO[] = voteTallyRows.map((v) => ({
    guessedUserId: v.guessed_user_id,
    name: v.name,
    avatarEmoji: v.avatar_emoji,
    votes: v.votes,
  }));

  const totalVotes = voteTally.reduce((sum, v) => sum + v.votes, 0);

  return {
    id: ctx.id,
    calendarId: ctx.calendar_id,
    dayNumber: ctx.day_number,
    title: ctx.title,
    description: ctx.description,
    instructions: ctx.instructions,
    category: ctx.category,
    subtype: ctx.subtype,
    scheduledDate: ctx.scheduled_date,
    submissionMode: ctx.submission_mode,
    quizOptions: ctx.quiz_options_json ? (JSON.parse(ctx.quiz_options_json) as string[]) : null,
    pointsReward: ctx.points_reward,
    guessPointsReward: ctx.guess_points_reward,
    isToday: ctx.scheduled_date === serverToday,
    isCompletedByMe: Boolean(mySubmission) || Boolean(myVoteRow),
    mySubmission,
    submissions,
    revealStatus,
    correctAuthor:
      isRevealed && resultRow?.correct_author_id && resultRow.author_name
        ? {
            id: resultRow.correct_author_id,
            name: resultRow.author_name,
            avatarEmoji: resultRow.author_emoji ?? '🎅',
          }
        : null,
    // Only reveal quiz answer after the user submits their own answer
    correctQuizOption: mySubmission ? ctx.correct_option : null,
    myVote: myVoteRow
      ? { submissionId: myVoteRow.submission_id, guessedUserId: myVoteRow.guessed_user_id }
      : null,
    voteTally,
    totalVotes,
    canReveal:
      member.role === 'admin' &&
      ctx.category === 'anonymous_guess' &&
      revealStatus === 'voting',
  };
}

function awardPointsOnce(
  db: DatabaseSync,
  userId: number,
  groupId: number,
  challengeId: number,
  points: number,
  reason: PointsReason
): boolean {
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO user_points (user_id, group_id, challenge_id, points, reason)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(userId, groupId, challengeId, points, reason);
  return res.changes > 0;
}

export async function submitChallengeAnswer(
  db: DatabaseSync,
  telegramBot: TelegramBotService | null,
  params: {
    challengeId: number;
    userId: number;
    answerText: string | null;
    mediaUrl: string | null;
    telegramMessageId?: string | null;
  }
): Promise<{ detail: ChallengeDetailDTO; pointsAwarded: number }> {
  const { challengeId, userId, telegramMessageId = null } = params;
  const answerText = params.answerText?.trim() || null;
  const mediaUrl = params.mediaUrl?.trim() || null;

  if (!answerText && !mediaUrl) {
    throw new AppError(400, 'Please provide a text answer or upload media.');
  }

  const ctx = getChallengeGroupContext(db, challengeId);
  requireGroupMember(db, ctx.group_id, userId);
  assertChallengeUnlocked(ctx.scheduled_date);

  if (ctx.submission_mode === 'quiz' && ctx.quiz_options_json) {
    const options = JSON.parse(ctx.quiz_options_json) as string[];
    if (!answerText || !options.includes(answerText)) {
      throw new AppError(400, 'Please select one of the valid trivia options.');
    }
  }

  const existing = db
    .prepare('SELECT id FROM challenge_submissions WHERE challenge_id = ? AND user_id = ?')
    .get(challengeId, userId) as { id: number } | undefined;
  if (existing) {
    throw new AppError(409, 'You have already submitted an answer for this challenge.');
  }

  const isAnonymous = ctx.category === 'anonymous_guess' ? 1 : 0;

  if (isAnonymous) {
    const currentResult = db
      .prepare('SELECT reveal_status FROM challenge_results WHERE challenge_id = ?')
      .get(challengeId) as { reveal_status: RevealStatus } | undefined;

    if (currentResult && currentResult.reveal_status !== 'hidden') {
      throw new AppError(
        409,
        'An anonymous submission is already live for voting on this door! Cast your guess below.'
      );
    }
  }

  const insertRes = db
    .prepare(
      `INSERT INTO challenge_submissions (challenge_id, user_id, answer_text, media_url, is_anonymous, telegram_message_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(challengeId, userId, answerText, mediaUrl, isAnonymous, telegramMessageId);

  const subId = Number(insertRes.lastInsertRowid);

  if (isAnonymous) {
    db.prepare(
      `UPDATE challenge_results
       SET featured_submission_id = ?, correct_author_id = ?, reveal_status = 'voting'
       WHERE challenge_id = ?`
    ).run(subId, userId, challengeId);
  }

  const reason: PointsReason =
    ctx.category === 'group' ? 'group_participation' : 'challenge_completion';
  const awarded = awardPointsOnce(
    db,
    userId,
    ctx.group_id,
    challengeId,
    ctx.points_reward,
    reason
  );

  if (telegramBot) {
    if (isAnonymous) {
      await telegramBot.publishAnonymousSubmission(
        ctx.group_id,
        challengeId,
        answerText,
        mediaUrl
      );
    } else if (ctx.category === 'group') {
      const user = db
        .prepare('SELECT name, avatar_emoji FROM users WHERE id = ?')
        .get(userId) as { name: string; avatar_emoji: string } | undefined;
      const group = db
        .prepare('SELECT telegram_chat_id FROM groups WHERE id = ?')
        .get(ctx.group_id) as { telegram_chat_id: string | null } | undefined;
      if (user && group) {
        const snippet = answerText ? `“${answerText}”` : '📸 Shared media!';
        await telegramBot.sendMessage(
          ctx.group_id,
          group.telegram_chat_id,
          'group_submission',
          `${user.avatar_emoji} <b>${user.name}</b> joined Day ${ctx.day_number} (${ctx.title}):\n${snippet}`
        );
      }
    }
  }

  return {
    detail: getChallengeDetail(db, challengeId, userId),
    pointsAwarded: awarded ? ctx.points_reward : 0,
  };
}

export function submitVote(
  db: DatabaseSync,
  params: {
    challengeId: number;
    voterId: number;
    guessedUserId: number;
  }
): ChallengeDetailDTO {
  const { challengeId, voterId, guessedUserId } = params;
  const ctx = getChallengeGroupContext(db, challengeId);
  requireGroupMember(db, ctx.group_id, voterId);
  assertChallengeUnlocked(ctx.scheduled_date);

  if (ctx.category !== 'anonymous_guess') {
    throw new AppError(400, 'Voting is only enabled for anonymous guessing challenges.');
  }

  // Ensure target candidate belongs to the group
  const candidate = db
    .prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?')
    .get(ctx.group_id, guessedUserId);
  if (!candidate) {
    throw new AppError(400, 'Selected participant is not a member of this group.');
  }

  const result = db
    .prepare('SELECT featured_submission_id, correct_author_id, reveal_status FROM challenge_results WHERE challenge_id = ?')
    .get(challengeId) as
    | {
        featured_submission_id: number | null;
        correct_author_id: number | null;
        reveal_status: RevealStatus;
      }
    | undefined;

  if (!result || result.reveal_status !== 'voting') {
    throw new AppError(400, 'Voting is not currently open for this challenge.');
  }

  if (result.correct_author_id === voterId) {
    throw new AppError(403, 'You submitted this anonymous entry—you cannot vote on your own submission!');
  }

  const existingVote = db
    .prepare('SELECT id FROM challenge_votes WHERE challenge_id = ? AND voter_id = ?')
    .get(challengeId, voterId);
  if (existingVote) {
    throw new AppError(409, 'You have already voted in this guessing round.');
  }

  db.prepare(
    `INSERT INTO challenge_votes (challenge_id, submission_id, voter_id, guessed_user_id)
     VALUES (?, ?, ?, ?)`
  ).run(challengeId, result.featured_submission_id, voterId, guessedUserId);

  return getChallengeDetail(db, challengeId, voterId);
}

export async function revealChallenge(
  db: DatabaseSync,
  telegramBot: TelegramBotService | null,
  params: { challengeId: number; actorId: number }
): Promise<{ detail: ChallengeDetailDTO; winnersCount: number }> {
  const { challengeId, actorId } = params;
  const ctx = getChallengeGroupContext(db, challengeId);
  const member = requireGroupMember(db, ctx.group_id, actorId);

  if (member.role !== 'admin') {
    throw new AppError(403, 'Only group admins can reveal anonymous challenge results.');
  }
  assertChallengeUnlocked(ctx.scheduled_date);

  if (ctx.category !== 'anonymous_guess') {
    throw new AppError(400, 'Only anonymous guessing challenges can be revealed.');
  }

  const result = db
    .prepare('SELECT correct_author_id, reveal_status FROM challenge_results WHERE challenge_id = ?')
    .get(challengeId) as { correct_author_id: number | null; reveal_status: RevealStatus } | undefined;

  if (!result || !result.correct_author_id) {
    throw new AppError(400, 'No anonymous submission exists to reveal yet.');
  }

  if (result.reveal_status === 'revealed') {
    throw new AppError(409, 'This challenge has already been revealed.');
  }

  db.prepare(
    `UPDATE challenge_results
     SET reveal_status = 'revealed', revealed_at = datetime('now')
     WHERE challenge_id = ?`
  ).run(challengeId);

  const correctVoters = db
    .prepare(
      `SELECT cv.voter_id, u.name
       FROM challenge_votes cv
       JOIN users u ON u.id = cv.voter_id
       WHERE cv.challenge_id = ? AND cv.guessed_user_id = ?`
    )
    .all(challengeId, result.correct_author_id) as Array<{ voter_id: number; name: string }>;

  for (const winner of correctVoters) {
    awardPointsOnce(
      db,
      winner.voter_id,
      ctx.group_id,
      challengeId,
      ctx.guess_points_reward,
      'correct_guess'
    );
  }

  const author = db
    .prepare('SELECT name, avatar_emoji FROM users WHERE id = ?')
    .get(result.correct_author_id) as { name: string; avatar_emoji: string } | undefined;

  if (telegramBot && author) {
    await telegramBot.publishRevealResult(
      ctx.group_id,
      challengeId,
      author.name,
      author.avatar_emoji,
      correctVoters.map((w) => w.name)
    );
  }

  return {
    detail: getChallengeDetail(db, challengeId, actorId),
    winnersCount: correctVoters.length,
  };
}

export function getLeaderboard(
  db: DatabaseSync,
  groupId: number,
  userId: number
): LeaderboardEntryDTO[] {
  requireGroupMember(db, groupId, userId);

  const rows = db
    .prepare(
      `SELECT u.id as user_id, u.name, u.avatar_emoji,
              COALESCE(SUM(up.points), 0) as total_points,
              COALESCE(SUM(CASE WHEN up.reason IN ('challenge_completion', 'group_participation') THEN 1 ELSE 0 END), 0) as challenges_completed,
              COALESCE(SUM(CASE WHEN up.reason = 'correct_guess' THEN 1 ELSE 0 END), 0) as correct_guesses
       FROM group_members gm
       JOIN users u ON u.id = gm.user_id
       LEFT JOIN user_points up ON up.user_id = u.id AND up.group_id = gm.group_id
       WHERE gm.group_id = ?
       GROUP BY u.id
       ORDER BY total_points DESC, correct_guesses DESC, challenges_completed DESC, u.name ASC`
    )
    .all(groupId) as Array<{
    user_id: number;
    name: string;
    avatar_emoji: string;
    total_points: number;
    challenges_completed: number;
    correct_guesses: number;
  }>;

  return rows.map((r, index) => ({
    rank: index + 1,
    userId: r.user_id,
    name: r.name,
    avatarEmoji: r.avatar_emoji,
    totalPoints: r.total_points,
    challengesCompleted: r.challenges_completed,
    correctGuesses: r.correct_guesses,
  }));
}
