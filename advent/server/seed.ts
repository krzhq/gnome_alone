import type { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { getServerDateISO, hashPassword } from './db.ts';
import type { ChallengeCategory, ChallengeSubtype, SubmissionMode } from '../shared/types.ts';

interface ChallengeTemplate {
  dayNumber: number;
  title: string;
  description: string;
  instructions: string;
  category: ChallengeCategory;
  subtype: ChallengeSubtype;
  submissionMode: SubmissionMode;
  quizOptions?: string[];
  correctOption?: string;
}

export const DEFAULT_ADVENT_TEMPLATES: ChallengeTemplate[] = [
  {
    dayNumber: 1,
    title: 'Ideal Christmas Gift in 3 Emojis',
    description: 'Describe your dream Christmas present using exactly three emojis—no words allowed!',
    instructions: 'Pick 3 emojis that hint at your ideal Secret Santa gift and submit them below (or via /submit in Telegram).',
    category: 'individual',
    subtype: 'three_emojis',
    submissionMode: 'emoji',
  },
  {
    dayNumber: 2,
    title: 'Christmas Trivia: Holiday Origins',
    description: 'Test your festive knowledge with today’s group trivia question!',
    instructions: 'Select the correct answer below to earn +5 participation points and compare answers with your group.',
    category: 'group',
    subtype: 'trivia',
    submissionMode: 'quiz',
    quizOptions: [
      'Germany (16th century)',
      'United Kingdom (Victorian era)',
      'Norway (19th century)',
      'Canada (1890s)',
    ],
    correctOption: 'Germany (16th century)',
  },
  {
    dayNumber: 3,
    title: 'Mystery Meme: Who Is This Holiday Mood?',
    description: 'An anonymous Secret Santa member dropped a festive meme. Can the group guess who sent it?',
    instructions: 'Vote for the group member you think submitted this anonymous meme. Correct guesses earn +10 points once revealed!',
    category: 'anonymous_guess',
    subtype: 'anonymous_meme',
    submissionMode: 'any',
  },
  {
    dayNumber: 4,
    title: 'Secret Elf Confession (Anonymous)',
    description: 'Submit a funny holiday confession or meme anonymously—the bot will publish it for everyone to guess!',
    instructions: 'Submit text or upload an image anonymously. Once published, everyone else will guess who wrote it!',
    category: 'anonymous_guess',
    subtype: 'anonymous_meme',
    submissionMode: 'any',
  },
  {
    dayNumber: 5,
    title: 'A Meme That Describes Your Personality',
    description: 'Today’s spotlight challenge! Find or describe the meme that captures your December energy.',
    instructions: 'Upload a meme image or paste an image link / funny caption to complete today’s door for +5 points.',
    category: 'individual',
    subtype: 'meme',
    submissionMode: 'any',
  },
  {
    dayNumber: 6,
    title: 'Unusual Holiday Fact About Yourself',
    description: 'Share one quirky or surprising winter/holiday fact your Secret Santa probably does not know!',
    instructions: 'Write 1–2 sentences about a funny tradition, hidden talent, or unusual winter memory.',
    category: 'individual',
    subtype: 'fact',
    submissionMode: 'text',
  },
  {
    dayNumber: 7,
    title: 'Daily Christmas Question: Ultimate Cozy Night',
    description: 'Hot cocoa with marshmallows, mulled cider, or gingerbread espresso—what is your ultimate cozy combo?',
    instructions: 'Join the group conversation by sharing your cozy winter ritual for +5 points.',
    category: 'group',
    subtype: 'daily_question',
    submissionMode: 'text',
  },
  {
    dayNumber: 8,
    title: 'Your Favorite Christmas Song',
    description: 'Drop the track that immediately puts you in the holiday spirit.',
    instructions: 'Share the song title, artist, and why you love it!',
    category: 'individual',
    subtype: 'song',
    submissionMode: 'text',
  },
  {
    dayNumber: 9,
    title: 'Anonymous Holiday Pet / Mug / Desk Photo',
    description: 'Snap a festive photo without showing your face—let the group guess whose desk or mug it is!',
    instructions: 'Upload a photo or image URL anonymously. Others will vote on who took it!',
    category: 'anonymous_guess',
    subtype: 'anonymous_meme',
    submissionMode: 'media',
  },
  {
    dayNumber: 10,
    title: 'Christmas Trivia: Reindeer Roster',
    description: 'Which famous reindeer was NOT in the original 1823 poem "A Visit from St. Nicholas"?',
    instructions: 'Pick your answer to earn +5 group participation points.',
    category: 'group',
    subtype: 'trivia',
    submissionMode: 'quiz',
    quizOptions: ['Rudolph', 'Blitzen', 'Comet', 'Dancer'],
    correctOption: 'Rudolph',
  },
  {
    dayNumber: 11,
    title: 'Share a Funny Holiday Photo',
    description: 'Ugly sweaters, tangled fairy lights, or questionable gingerbread architecture—show us!',
    instructions: 'Upload a funny photo or share a hilarious caption.',
    category: 'individual',
    subtype: 'photo',
    submissionMode: 'any',
  },
  {
    dayNumber: 12,
    title: 'Group Wish Wall for 2027',
    description: 'Leave a warm wish or mini-toast for the whole Secret Santa crew.',
    instructions: 'Write a short wish for your groupmates (+5 points).',
    category: 'group',
    subtype: 'wishes',
    submissionMode: 'text',
  },
  {
    dayNumber: 13,
    title: 'Mystery Childhood Tradition',
    description: 'Describe a weird or wonderful childhood holiday habit anonymously!',
    instructions: 'Submit anonymously and let the group guess who had that tradition.',
    category: 'anonymous_guess',
    subtype: 'anonymous_meme',
    submissionMode: 'text',
  },
  {
    dayNumber: 14,
    title: 'Movie Marathon Pick in 3 Emojis',
    description: 'Summarize your all-time favorite winter movie using just 3 emojis.',
    instructions: 'Submit 3 emojis—bonus fun if people can recognize the movie!',
    category: 'individual',
    subtype: 'three_emojis',
    submissionMode: 'emoji',
  },
  {
    dayNumber: 15,
    title: 'Group Mini-Challenge: 1-Word Winter Story',
    description: 'Add a festive sentence to our collaborative North Pole disaster-comedy story!',
    instructions: 'Read the latest submissions and add your own festive twist.',
    category: 'group',
    subtype: 'group_activity',
    submissionMode: 'text',
  },
  {
    dayNumber: 16,
    title: 'Unpopular Holiday Food Opinion',
    description: 'Fruitcake defender? Pineapple on holiday ham? Confess anonymously!',
    instructions: 'Submit your hot take anonymously and watch the group guess who wrote it.',
    category: 'anonymous_guess',
    subtype: 'anonymous_meme',
    submissionMode: 'text',
  },
  {
    dayNumber: 17,
    title: 'Secret Santa Clue Drop',
    description: 'Give a harmless, cryptic 5-word hint about the gift you are preparing (without naming anyone!).',
    instructions: 'Write a playful 5-word hint to build suspense.',
    category: 'individual',
    subtype: 'fact',
    submissionMode: 'text',
  },
  {
    dayNumber: 18,
    title: 'Christmas Trivia: Snowflakes',
    description: 'How many sides does a classic natural ice crystal snowflake typically have?',
    instructions: 'Choose the right answer to earn +5 points.',
    category: 'group',
    subtype: 'trivia',
    submissionMode: 'quiz',
    quizOptions: ['6 sides', '4 sides', '8 sides', '12 sides'],
    correctOption: '6 sides',
  },
  {
    dayNumber: 19,
    title: 'Holiday Playlist Swap',
    description: 'Name one underrated winter song everyone should hear before New Year’s.',
    instructions: 'Share the track name and artist.',
    category: 'individual',
    subtype: 'song',
    submissionMode: 'text',
  },
  {
    dayNumber: 20,
    title: 'Anonymous Elf Roast (Gentle & Funny)',
    description: 'Share the funniest work/friend-group moment of this year anonymously.',
    instructions: 'Post anonymously so the group can vote on the author!',
    category: 'anonymous_guess',
    subtype: 'anonymous_meme',
    submissionMode: 'text',
  },
  {
    dayNumber: 21,
    title: 'Daily Question: Wrapping Style',
    description: 'Origami perfectionist, chaotic tape mountain, or gift-bag hero—what is your wrapping style?',
    instructions: 'Confess your gift-wrapping personality in the group thread.',
    category: 'group',
    subtype: 'daily_question',
    submissionMode: 'text',
  },
  {
    dayNumber: 22,
    title: 'Festive Aesthetic Photo',
    description: 'Show a corner of your world decorated for winter—lights, tree, snow, or cozy socks.',
    instructions: 'Upload an image or describe your holiday setup.',
    category: 'individual',
    subtype: 'photo',
    submissionMode: 'any',
  },
  {
    dayNumber: 23,
    title: 'Final Mystery Meme Before Gift Day',
    description: 'Drop one last anonymous meme capturing your excitement for tomorrow’s exchange!',
    instructions: 'Submit anonymously; votes lock before the grand reveal.',
    category: 'anonymous_guess',
    subtype: 'anonymous_meme',
    submissionMode: 'any',
  },
  {
    dayNumber: 24,
    title: 'Grand Secret Santa Eve Toast',
    description: 'We made it to Day 24! Share a final thank-you or excitement note before gifts are opened.',
    instructions: 'Write a celebratory message for the whole Secret Santa group!',
    category: 'group',
    subtype: 'wishes',
    submissionMode: 'text',
  },
];

function addDaysISO(baseISO: string, offsetDays: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d + offsetDays);
  return new Date(utc).toISOString().slice(0, 10);
}

export function populateCalendarChallenges(
  db: DatabaseSync,
  calendarId: number,
  startDate: string,
  totalDays = 24
): void {
  const insertChallenge = db.prepare(`
    INSERT INTO challenges (
      calendar_id, day_number, title, description, instructions,
      category, subtype, scheduled_date, submission_mode,
      quiz_options_json, correct_option, points_reward, guess_points_reward
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 5, 10)
  `);

  const insertResult = db.prepare(`
    INSERT INTO challenge_results (challenge_id, reveal_status)
    VALUES (?, 'hidden')
  `);

  const templates = DEFAULT_ADVENT_TEMPLATES.slice(0, totalDays);
  for (const tpl of templates) {
    const scheduledDate = addDaysISO(startDate, tpl.dayNumber - 1);
    const res = insertChallenge.run(
      calendarId,
      tpl.dayNumber,
      tpl.title,
      tpl.description,
      tpl.instructions,
      tpl.category,
      tpl.subtype,
      scheduledDate,
      tpl.submissionMode,
      tpl.quizOptions ? JSON.stringify(tpl.quizOptions) : null,
      tpl.correctOption ?? null
    );
    insertResult.run(Number(res.lastInsertRowid));
  }
}

export function seedDatabaseIfEmpty(db: DatabaseSync): void {
  const countRow = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
  if (countRow.c > 0) return;

  const passwordHash = hashPassword('santa2026');
  const demoUsers = [
    { name: 'Alice Frost', email: 'alice@northpole.demo', avatar: '🎄', username: 'alice_frost', wishlist: 'Matcha whisk set, cozy wool socks, mystery novels' },
    { name: 'Bob Evergreen', email: 'bob@northpole.demo', avatar: '🦌', username: 'bob_evergreen', wishlist: 'Specialty coffee beans, mechanical keyboard keycaps' },
    { name: 'Charlie Snow', email: 'charlie@northpole.demo', avatar: '⛄', username: 'charlie_snow', wishlist: 'Board games, scented cedar candles, enamel pins' },
    { name: 'Diana Holly', email: 'diana@northpole.demo', avatar: '🎁', username: 'diana_holly', wishlist: 'Sketchbook, fountain pen ink, dark chocolate' },
    { name: 'Eve Starlight', email: 'eve@northpole.demo', avatar: '⭐', username: 'eve_starlight', wishlist: 'Ceramic mug, vinyl records, peppermint tea' },
  ];

  const insertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, avatar_emoji, telegram_username, telegram_link_code)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const userIds: number[] = [];
  for (const u of demoUsers) {
    const code = 'LINK-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const res = insertUser.run(u.name, u.email, passwordHash, u.avatar, u.username, code);
    userIds.push(Number(res.lastInsertRowid));
  }

  const groupRes = db.prepare(`
    INSERT INTO groups (name, invite_code, owner_id, santa_drawn)
    VALUES (?, ?, ?, 1)
  `).run('North Pole Crew 2026', 'SANTA26', userIds[0]);
  const groupId = Number(groupRes.lastInsertRowid);

  // Assign circular Secret Santa pairings (Alice -> Bob -> Charlie -> Diana -> Eve -> Alice)
  const insertMember = db.prepare(`
    INSERT INTO group_members (group_id, user_id, role, wishlist, assigned_recipient_id)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (let i = 0; i < userIds.length; i++) {
    const recipientId = userIds[(i + 1) % userIds.length];
    insertMember.run(
      groupId,
      userIds[i],
      i === 0 ? 'admin' : 'member',
      demoUsers[i].wishlist,
      recipientId
    );
  }

  // Start calendar 4 days ago so Days 1..5 are open (Day 5 = Today), Days 6..24 are locked!
  const startDate = getServerDateISO(-4);
  const endDate = addDaysISO(startDate, 23);

  const calRes = db.prepare(`
    INSERT INTO advent_calendars (group_id, title, start_date, end_date, total_days, status)
    VALUES (?, ?, ?, ?, 24, 'active')
  `).run(groupId, 'North Pole Advent Challenge 2026', startDate, endDate);
  const calendarId = Number(calRes.lastInsertRowid);

  populateCalendarChallenges(db, calendarId, startDate, 24);

  const getChallengeId = db.prepare(
    'SELECT id FROM challenges WHERE calendar_id = ? AND day_number = ?'
  );
  const day1Id = (getChallengeId.get(calendarId, 1) as { id: number }).id;
  const day2Id = (getChallengeId.get(calendarId, 2) as { id: number }).id;
  const day3Id = (getChallengeId.get(calendarId, 3) as { id: number }).id;

  const insertSubmission = db.prepare(`
    INSERT INTO challenge_submissions (challenge_id, user_id, answer_text, media_url, is_anonymous)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertPoints = db.prepare(`
    INSERT INTO user_points (user_id, group_id, challenge_id, points, reason)
    VALUES (?, ?, ?, ?, ?)
  `);

  // Day 1 sample submissions (Bob & Diana)
  insertSubmission.run(day1Id, userIds[1], '☕ 🎧 🎮', null, 0);
  insertPoints.run(userIds[1], groupId, day1Id, 5, 'challenge_completion');

  insertSubmission.run(day1Id, userIds[3], '🎨 🖋️ 🍫', null, 0);
  insertPoints.run(userIds[3], groupId, day1Id, 5, 'challenge_completion');

  // Day 2 sample group trivia submission (Bob)
  insertSubmission.run(day2Id, userIds[1], 'Germany (16th century)', null, 0);
  insertPoints.run(userIds[1], groupId, day2Id, 5, 'group_participation');

  // Day 3 Anonymous Guessing Challenge:
  // Diana submitted anonymously, currently in 'voting' state!
  // Charlie already voted (for Bob). Alice, Bob, Eve can still vote, and Alice (admin) can Reveal!
  const anonSubRes = insertSubmission.run(
    day3Id,
    userIds[3], // Diana (hidden until reveal!)
    'Me on December 1st promising to budget vs me on December 20th buying 14 rolls of glittery wrapping paper ✨🎁💸',
    null,
    1
  );
  const anonSubId = Number(anonSubRes.lastInsertRowid);
  insertPoints.run(userIds[3], groupId, day3Id, 5, 'challenge_completion');

  db.prepare(`
    UPDATE challenge_results
    SET featured_submission_id = ?, correct_author_id = ?, reveal_status = 'voting'
    WHERE challenge_id = ?
  `).run(anonSubId, userIds[3], day3Id);

  // Charlie casts a vote on Day 3
  db.prepare(`
    INSERT INTO challenge_votes (challenge_id, submission_id, voter_id, guessed_user_id)
    VALUES (?, ?, ?, ?)
  `).run(day3Id, anonSubId, userIds[2], userIds[1]);

  // Seed an initial log entry explaining Telegram mode
  db.prepare(`
    INSERT INTO telegram_logs (group_id, direction, event_type, payload_json, status, error_message)
    VALUES (?, 'outbound', 'challenge_published', ?, 'skipped_unconfigured', 'TELEGRAM_BOT_TOKEN is not configured; live Telegram delivery is disabled.')
  `).run(
    groupId,
    JSON.stringify({
      dayNumber: 3,
      title: 'Mystery Meme: Who Is This Holiday Mood?',
      note: 'Anonymous submission ready for group voting',
    })
  );
}
