import React from 'react';
import { Award, Trophy } from 'lucide-react';
import type { LeaderboardEntryDTO } from '../../shared/types';

interface Props {
  entries: LeaderboardEntryDTO[];
  currentUserId: number;
  groupName: string;
}

export const LeaderboardView: React.FC<Props> = ({ entries, currentUserId, groupName }) => {
  return (
    <div className="cream-card">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div>
          <h2 style={{ margin: 0, color: '#0e3424', display: 'flex', alignItems: 'center', gap: 9 }}>
            <Trophy size={24} color="#cf992f" /> {groupName} Leaderboard
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '0.88rem', color: '#465249' }}>
            Earn <strong>+5 pts</strong> per daily/group challenge and <strong>+10 pts</strong> for guessing an anonymous author correctly!
          </p>
        </div>
        <span className="category-pill">
          <Award size={15} /> {entries.length} Participants
        </span>
      </div>

      <div
        className="lb-row"
        style={{
          background: '#f2e4c7',
          borderColor: '#dfcca3',
          fontWeight: 700,
          fontSize: '0.8rem',
          textTransform: 'uppercase',
          letterSpacing: '0.03em',
          color: '#465249',
        }}
      >
        <div>Rank</div>
        <div>Participant</div>
        <div className="lb-hide-sm">Challenges</div>
        <div className="lb-hide-sm">Guesses</div>
        <div style={{ textAlign: 'right' }}>Total Pts</div>
      </div>

      {entries.map((e) => {
        const isMe = e.userId === currentUserId;
        const medal =
          e.rank === 1 ? '🥇' : e.rank === 2 ? '🥈' : e.rank === 3 ? '🥉' : `#${e.rank}`;
        return (
          <div
            key={e.userId}
            className="lb-row"
            style={{
              borderColor: isMe ? '#164934' : undefined,
              background: isMe ? '#eef8f2' : undefined,
            }}
          >
            <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>{medal}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 700 }}>
              <span style={{ fontSize: '1.35rem' }}>{e.avatarEmoji}</span>
              <span>
                {e.name}
                {isMe && (
                  <span style={{ marginLeft: 7, fontSize: '0.76rem', color: '#164934' }}>
                    (You)
                  </span>
                )}
              </span>
            </div>
            <div className="lb-hide-sm" style={{ color: '#465249' }}>
              {e.challengesCompleted}
            </div>
            <div className="lb-hide-sm" style={{ color: '#465249' }}>
              {e.correctGuesses}
            </div>
            <div style={{ textAlign: 'right', fontWeight: 800, color: '#8f1622', fontSize: '1.05rem' }}>
              {e.totalPoints} pts
            </div>
          </div>
        );
      })}
    </div>
  );
};
