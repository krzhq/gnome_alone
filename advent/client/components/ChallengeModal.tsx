import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  HelpCircle,
  Image as ImageIcon,
  Send,
  Sparkles,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { ChallengeDetailDTO, GroupMemberDTO } from '../../shared/types';

interface Props {
  challengeId: number;
  members: GroupMemberDTO[];
  onClose: () => void;
  onUpdated: () => void;
}

const QUICK_EMOJIS = ['🎁', '☕', '🎧', '🎮', '📚', '🕯️', '🧦', '🍫', '🎄', '❄️', '🐾', '✈️'];

export const ChallengeModal: React.FC<Props> = ({
  challengeId,
  members,
  onClose,
  onUpdated,
}) => {
  const [detail, setDetail] = useState<ChallengeDetailDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [answerText, setAnswerText] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [voting, setVoting] = useState(false);
  const [revealing, setRevealing] = useState(false);

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getChallenge(challengeId);
      setDetail(res.challenge);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load challenge');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetail();
  }, [challengeId]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const res = await api.uploadImage(file);
      setMediaUrl(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.submitChallenge(detail.id, {
        answerText: answerText.trim() || null,
        mediaUrl: mediaUrl.trim() || null,
      });
      setDetail(res.challenge);
      setAnswerText('');
      setMediaUrl('');
      setSuccessMsg(
        res.pointsAwarded > 0
          ? `Submitted! You earned +${res.pointsAwarded} points.`
          : 'Submitted!'
      );
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVote = async (guessedUserId: number) => {
    if (!detail) return;
    setVoting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.voteChallenge(detail.id, guessedUserId);
      setDetail(res.challenge);
      setSuccessMsg('Vote locked in! Points will be awarded when the author is revealed.');
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vote failed');
    } finally {
      setVoting(false);
    }
  };

  const handleReveal = async () => {
    if (!detail) return;
    setRevealing(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.revealChallenge(detail.id);
      setDetail(res.challenge);
      setSuccessMsg(
        `Author revealed! ${res.winnersCount} participant(s) earned +${detail.guessPointsReward} points.`
      );
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reveal failed');
    } finally {
      setRevealing(false);
    }
  };

  const canSubmit =
    detail &&
    !detail.mySubmission &&
    (detail.category !== 'anonymous_guess' || detail.revealStatus === 'hidden');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <div>
            {detail && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                <span className="category-pill">Day {detail.dayNumber}</span>
                <span
                  className={`category-pill ${
                    detail.category === 'anonymous_guess'
                      ? 'anon'
                      : detail.category === 'group'
                        ? 'group'
                        : ''
                  }`}
                >
                  {detail.category === 'anonymous_guess'
                    ? '🕵️ Anonymous Guessing'
                    : detail.category === 'group'
                      ? '🎄 Group Activity'
                      : '🎁 Individual Challenge'}
                </span>
                <span className="category-pill">📅 {detail.scheduledDate}</span>
                {detail.isCompletedByMe && (
                  <span
                    className="category-pill"
                    style={{ background: '#164934', color: '#fffcf5' }}
                  >
                    <CheckCircle2 size={14} /> Completed
                  </span>
                )}
              </div>
            )}
            <h2 style={{ margin: 0, fontSize: '1.5rem', color: '#0e3424' }}>
              {loading ? 'Opening Advent Door...' : detail?.title ?? 'Challenge'}
            </h2>
          </div>

          <button
            className="btn btn-cream"
            onClick={onClose}
            aria-label="Close modal"
            style={{ padding: '6px 10px' }}
          >
            <X size={18} />
          </button>
        </div>

        {error && <div className="alert alert-error" style={{ marginTop: 14 }}>{error}</div>}
        {successMsg && (
          <div className="alert alert-success" style={{ marginTop: 14 }}>{successMsg}</div>
        )}

        {!loading && detail && (
          <>
            <p style={{ margin: '12px 0 6px', fontSize: '0.98rem', lineHeight: 1.55 }}>
              {detail.description}
            </p>
            <div
              style={{
                background: '#f5ebd6',
                borderLeft: '4px solid #b0202e',
                padding: '10px 12px',
                borderRadius: '0 10px 10px 0',
                fontSize: '0.88rem',
                color: '#3f473f',
                marginBottom: 14,
              }}
            >
              <strong>Instructions:</strong> {detail.instructions}
            </div>

            {/* Submission Form */}
            {canSubmit && (
              <form className="submission-box" onSubmit={handleSubmit}>
                <h3 style={{ margin: '0 0 10px', fontSize: '1.05rem', color: '#0e3424' }}>
                  {detail.category === 'anonymous_guess'
                    ? '🕵️ Submit Anonymously (+5 pts)'
                    : `✨ Complete Challenge (+${detail.pointsReward} pts)`}
                </h3>

                {detail.category === 'anonymous_guess' && (
                  <p style={{ margin: '0 0 10px', fontSize: '0.84rem', color: '#8f1622' }}>
                    Your name and avatar stay hidden from everyone until the group admin reveals the round.
                  </p>
                )}

                {detail.submissionMode === 'quiz' && detail.quizOptions ? (
                  <div>
                    {detail.quizOptions.map((opt) => (
                      <label
                        key={opt}
                        className={`quiz-option ${answerText === opt ? 'selected' : ''}`}
                      >
                        <input
                          type="radio"
                          name="quizOpt"
                          value={opt}
                          checked={answerText === opt}
                          onChange={() => setAnswerText(opt)}
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <>
                    {detail.submissionMode === 'emoji' && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                        {QUICK_EMOJIS.map((em) => (
                          <button
                            key={em}
                            type="button"
                            className="btn btn-cream"
                            style={{ padding: '4px 9px', fontSize: '1.05rem' }}
                            onClick={() => setAnswerText((prev) => `${prev}${em}`.trim())}
                          >
                            {em}
                          </button>
                        ))}
                      </div>
                    )}

                    <textarea
                      className="textarea"
                      rows={3}
                      placeholder={
                        detail.submissionMode === 'emoji'
                          ? 'Enter 3 emojis (e.g. ☕ 🎧 📚)...'
                          : 'Write your answer, song, fact, or meme caption...'
                      }
                      value={answerText}
                      onChange={(e) => setAnswerText(e.target.value)}
                    />

                    {(detail.submissionMode === 'media' || detail.submissionMode === 'any') && (
                      <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                        <label className="btn btn-cream" style={{ cursor: 'pointer' }}>
                          <Upload size={15} />
                          {uploading ? 'Uploading...' : 'Upload Image'}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            hidden
                            onChange={handleFileUpload}
                          />
                        </label>
                        <input
                          className="input"
                          style={{ flex: 1, minWidth: 200 }}
                          placeholder="...or paste an image URL (https://...)"
                          value={mediaUrl}
                          onChange={(e) => setMediaUrl(e.target.value)}
                        />
                      </div>
                    )}

                    {mediaUrl && (
                      <div style={{ marginTop: 10 }}>
                        <div style={{ fontSize: '0.8rem', color: '#465249', display: 'flex', alignItems: 'center', gap: 5 }}>
                          <ImageIcon size={14} /> Attached media preview:
                        </div>
                        <img src={mediaUrl} alt="Upload preview" className="submission-img" />
                      </div>
                    )}
                  </>
                )}

                <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={submitting || uploading}
                  >
                    <Send size={15} />
                    {submitting
                      ? 'Submitting...'
                      : detail.category === 'anonymous_guess'
                        ? 'Submit Anonymously & Publish for Voting'
                        : 'Submit Answer'}
                  </button>
                </div>
              </form>
            )}

            {/* Trivia Feedback */}
            {detail.submissionMode === 'quiz' && detail.mySubmission && detail.correctQuizOption && (
              <div
                className={`alert ${
                  detail.mySubmission.answerText === detail.correctQuizOption
                    ? 'alert-success'
                    : 'alert-warning'
                }`}
                style={{ marginTop: 12 }}
              >
                {detail.mySubmission.answerText === detail.correctQuizOption
                  ? `🎉 Spot on! "${detail.correctQuizOption}" is the right answer (+${detail.pointsReward} pts).`
                  : `Your answer: "${detail.mySubmission.answerText}". Correct answer: "${detail.correctQuizOption}". You still earned +${detail.pointsReward} participation points!`}
              </div>
            )}

            {/* Anonymous Guessing & Voting Section */}
            {detail.category === 'anonymous_guess' && (
              <div className="submission-box">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <h3 style={{ margin: 0, fontSize: '1.08rem', color: '#8f1622', display: 'flex', alignItems: 'center', gap: 7 }}>
                    <HelpCircle size={18} />
                    {detail.revealStatus === 'hidden'
                      ? 'Waiting for First Anonymous Submission'
                      : detail.revealStatus === 'voting'
                        ? 'Guess the Mystery Author (+10 pts)'
                        : 'Round Revealed!'}
                  </h3>

                  {detail.canReveal && (
                    <button
                      type="button"
                      className="btn btn-gold"
                      onClick={handleReveal}
                      disabled={revealing}
                    >
                      <Eye size={15} />
                      {revealing ? 'Revealing...' : 'Reveal Author & Award +10 pts'}
                    </button>
                  )}
                </div>

                {detail.revealStatus === 'revealed' && detail.correctAuthor && (
                  <div className="alert alert-success" style={{ marginTop: 10, marginBottom: 4 }}>
                    <Sparkles size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                    The secret author was{' '}
                    <strong>
                      {detail.correctAuthor.avatarEmoji} {detail.correctAuthor.name}
                    </strong>
                    !
                    {detail.myVote && (
                      <span>
                        {' '}
                        {detail.myVote.guessedUserId === detail.correctAuthor.id
                          ? '— You guessed right (+10 pts)!'
                          : '— Better luck on the next mystery door!'}
                      </span>
                    )}
                  </div>
                )}

                {detail.revealStatus === 'voting' && (
                  <div style={{ marginTop: 10 }}>
                    {detail.mySubmission?.isMine ? (
                      <div className="alert alert-warning" style={{ marginBottom: 0 }}>
                        🤫 You submitted this anonymous entry! Sit back and watch your groupmates guess who sent it.
                      </div>
                    ) : (
                      <>
                        <div style={{ fontSize: '0.88rem', color: '#465249' }}>
                          {detail.myVote
                            ? 'Your guess is locked in:'
                            : 'Tap who you think submitted this anonymous entry:'}
                        </div>
                        <div className="vote-grid">
                          {members.map((m) => {
                            const count =
                              detail.voteTally.find((v) => v.guessedUserId === m.userId)?.votes ?? 0;
                            const isChosen = detail.myVote?.guessedUserId === m.userId;
                            return (
                              <button
                                key={m.userId}
                                type="button"
                                className={`vote-btn ${isChosen ? 'chosen' : ''}`}
                                disabled={Boolean(detail.myVote) || voting}
                                onClick={() => handleVote(m.userId)}
                              >
                                <span>
                                  {m.avatarEmoji} {m.name}
                                </span>
                                <span style={{ fontSize: '0.78rem', color: '#6b766d' }}>
                                  {count} {count === 1 ? 'vote' : 'votes'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Submissions Feed */}
            <div style={{ marginTop: 18 }}>
              <h3 style={{ margin: '0 0 8px', fontSize: '1.05rem', color: '#0e3424', display: 'flex', alignItems: 'center', gap: 7 }}>
                <Users size={17} /> Group Submissions ({detail.submissions.length})
              </h3>
              {detail.submissions.length === 0 ? (
                <p style={{ color: '#6b766d', fontSize: '0.9rem' }}>
                  No submissions yet. Be the first elf to open this challenge!
                </p>
              ) : (
                detail.submissions.map((s) => (
                  <div key={s.id} className="submission-item">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <strong style={{ fontSize: '0.92rem' }}>
                        {s.author
                          ? `${s.author.avatarEmoji} ${s.author.name}`
                          : '🕵️ Mystery Elf (Author Hidden)'}
                        {s.isMine && (
                          <span style={{ marginLeft: 8, fontSize: '0.76rem', color: '#164934' }}>
                            (You)
                          </span>
                        )}
                      </strong>
                      <span style={{ fontSize: '0.76rem', color: '#6b766d' }}>
                        {s.submittedAt.slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>
                    {s.answerText && (
                      <div style={{ fontSize: '0.95rem', lineHeight: 1.45 }}>{s.answerText}</div>
                    )}
                    {s.mediaUrl && (
                      <img src={s.mediaUrl} alt="Submission media" className="submission-img" />
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
