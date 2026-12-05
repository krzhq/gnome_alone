export type ChallengeCategory = 'individual' | 'group' | 'anonymous_guess';

export type ChallengeSubtype =
  | 'meme'
  | 'fact'
  | 'song'
  | 'three_emojis'
  | 'photo'
  | 'daily_question'
  | 'trivia'
  | 'wishes'
  | 'group_activity'
  | 'anonymous_meme';

export type SubmissionMode = 'text' | 'media' | 'quiz' | 'emoji' | 'any';

export type RevealStatus = 'hidden' | 'voting' | 'revealed';

export type PointsReason =
  | 'challenge_completion'
  | 'group_participation'
  | 'correct_guess';

export interface UserDTO {
  id: number;
  name: string;
  email: string;
  avatarEmoji: string;
  telegramUsername: string | null;
  telegramLinked: boolean;
}

export interface GroupMemberDTO {
  userId: number;
  name: string;
  avatarEmoji: string;
  role: 'admin' | 'member';
  wishlist: string;
  telegramLinked: boolean;
}

export interface GroupSummaryDTO {
  id: number;
  name: string;
  inviteCode: string;
  role: 'admin' | 'member';
  telegramChatId: string | null;
  santaDrawn: boolean;
  memberCount: number;
  assignedRecipient: {
    userId: number;
    name: string;
    avatarEmoji: string;
    wishlist: string;
  } | null;
}

export interface AdventCalendarDTO {
  id: number;
  groupId: number;
  title: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  status: 'active' | 'draft' | 'completed';
  serverToday: string;
}

export interface CalendarDoorDTO {
  id: number;
  dayNumber: number;
  title: string;
  category: ChallengeCategory;
  subtype: ChallengeSubtype;
  scheduledDate: string;
  isLocked: boolean;
  isToday: boolean;
  isCompletedByMe: boolean;
  submissionCount: number;
  revealStatus: RevealStatus;
  pointsReward: number;
  guessPointsReward: number;
}

export interface PublicSubmissionDTO {
  id: number;
  challengeId: number;
  answerText: string | null;
  mediaUrl: string | null;
  isAnonymous: boolean;
  submittedAt: string;
  isMine: boolean;
  author: {
    id: number;
    name: string;
    avatarEmoji: string;
  } | null;
}

export interface VoteCandidateTallyDTO {
  guessedUserId: number;
  name: string;
  avatarEmoji: string;
  votes: number;
}

export interface ChallengeDetailDTO {
  id: number;
  calendarId: number;
  dayNumber: number;
  title: string;
  description: string;
  instructions: string;
  category: ChallengeCategory;
  subtype: ChallengeSubtype;
  scheduledDate: string;
  submissionMode: SubmissionMode;
  quizOptions: string[] | null;
  pointsReward: number;
  guessPointsReward: number;
  isToday: boolean;
  isCompletedByMe: boolean;
  mySubmission: PublicSubmissionDTO | null;
  submissions: PublicSubmissionDTO[];
  revealStatus: RevealStatus;
  correctAuthor: {
    id: number;
    name: string;
    avatarEmoji: string;
  } | null;
  correctQuizOption: string | null;
  myVote: {
    submissionId: number | null;
    guessedUserId: number;
  } | null;
  voteTally: VoteCandidateTallyDTO[];
  totalVotes: number;
  canReveal: boolean;
}

export interface LeaderboardEntryDTO {
  rank: number;
  userId: number;
  name: string;
  avatarEmoji: string;
  totalPoints: number;
  challengesCompleted: number;
  correctGuesses: number;
}

export interface TelegramStatusDTO {
  configured: boolean;
  mode: 'polling' | 'webhook' | 'unconfigured';
  botUsername: string | null;
  linkedGroupChatId: string | null;
  userTelegramLinked: boolean;
  recentLogs: Array<{
    id: number;
    direction: 'outbound' | 'inbound';
    eventType: string;
    status: string;
    summary: string;
    createdAt: string;
  }>;
}
