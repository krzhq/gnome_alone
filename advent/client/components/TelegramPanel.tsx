import React, { useState } from 'react';
import { Bot, Link2, Radio, Send } from 'lucide-react';
import { api } from '../api';
import type { GroupSummaryDTO, TelegramStatusDTO } from '../../shared/types';

interface Props {
  group: GroupSummaryDTO;
  telegram: TelegramStatusDTO | null;
  telegramLinkCode: string;
  onRefresh: () => Promise<void>;
}

export const TelegramPanel: React.FC<Props> = ({
  group,
  telegram,
  telegramLinkCode,
  onRefresh,
}) => {
  const [chatIdInput, setChatIdInput] = useState(telegram?.linkedGroupChatId ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleLinkChat = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      await api.linkTelegramGroup(group.id, chatIdInput.trim());
      setMsg('Saved Telegram group chat ID.');
      await onRefresh();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed to save chat ID');
    } finally {
      setBusy(false);
    }
  };

  const handleNotifyToday = async () => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await api.notifyTodayTelegram(group.id);
      setMsg(
        res.configured
          ? 'Broadcast sent (or queued) to Telegram! Check the event log below.'
          : 'TELEGRAM_BOT_TOKEN is not configured—event logged as skipped_unconfigured without fake delivery.'
      );
      await onRefresh();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Broadcast failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="two-col">
      <div className="cream-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, color: '#0e3424', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bot size={22} color="#164934" /> Telegram Bot Integration
          </h2>
          <span
            className="category-pill"
            style={{
              background: telegram?.configured ? '#e2f2e9' : '#fff3cd',
              color: telegram?.configured ? '#11442d' : '#7a5200',
            }}
          >
            <Radio size={13} />
            {telegram?.configured ? `Active (${telegram.mode})` : 'Unconfigured'}
          </span>
        </div>

        {!telegram?.configured && (
          <div className="alert alert-warning" style={{ marginTop: 14 }}>
            <strong>Telegram credentials are not configured.</strong> Set{' '}
            <code>TELEGRAM_BOT_TOKEN</code> (and optionally <code>TELEGRAM_BOT_USERNAME</code>) in{' '}
            <code>.env</code> and restart the server to enable live Telegram delivery. Until then,
            outbound bot events are logged transparently as <code>skipped_unconfigured</code>.
          </div>
        )}

        {msg && <div className="alert alert-success" style={{ marginTop: 12 }}>{msg}</div>}
        {err && <div className="alert alert-error" style={{ marginTop: 12 }}>{err}</div>}

        <div className="submission-box">
          <h3 style={{ margin: '0 0 8px', fontSize: '1rem', color: '#0e3424' }}>
            1. Link Your Personal Telegram Account
          </h3>
          <p style={{ margin: '0 0 8px', fontSize: '0.86rem', color: '#465249' }}>
            Message your bot in Telegram with this command to submit challenges via DM and vote via inline buttons:
          </p>
          <code
            style={{
              display: 'block',
              padding: '9px 12px',
              background: '#ffffff',
              border: '1px solid #dfd3ba',
              borderRadius: 8,
              fontWeight: 700,
              color: '#8f1622',
            }}
          >
            /start {telegramLinkCode}
          </code>
          <div style={{ fontSize: '0.82rem', marginTop: 6, color: '#465249' }}>
            Status:{' '}
            <strong>{telegram?.userTelegramLinked ? '✅ Linked' : 'Not linked yet'}</strong>
          </div>
        </div>

        <div className="submission-box">
          <h3 style={{ margin: '0 0 8px', fontSize: '1rem', color: '#0e3424' }}>
            2. Link Group Chat ({group.name})
          </h3>
          <p style={{ margin: '0 0 8px', fontSize: '0.86rem', color: '#465249' }}>
            Add the bot to your Telegram group and send:
          </p>
          <code
            style={{
              display: 'block',
              padding: '9px 12px',
              background: '#ffffff',
              border: '1px solid #dfd3ba',
              borderRadius: 8,
              fontWeight: 700,
              color: '#0e3424',
              marginBottom: 10,
            }}
          >
            /linkgroup {group.inviteCode}
          </code>

          {group.role === 'admin' && (
            <form onSubmit={handleLinkChat} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 180 }}
                placeholder="Or enter Telegram Chat ID manually (e.g. -100...)"
                value={chatIdInput}
                onChange={(e) => setChatIdInput(e.target.value)}
              />
              <button type="submit" className="btn btn-cream" style={{ borderColor: '#cf992f' }} disabled={busy}>
                <Link2 size={15} /> Save Chat ID
              </button>
            </form>
          )}
        </div>

        {group.role === 'admin' && (
          <div style={{ marginTop: 14 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleNotifyToday}
              disabled={busy}
            >
              <Send size={15} /> Trigger Daily Challenge Notification
            </button>
          </div>
        )}
      </div>

      <div className="cream-card">
        <h2 style={{ margin: '0 0 10px', color: '#0e3424' }}>Bot Commands &amp; Event Log</h2>
        <div style={{ fontSize: '0.85rem', color: '#465249', lineHeight: 1.55, marginBottom: 14 }}>
          <div><code>/start &lt;LINK_CODE&gt;</code> — Link your user account</div>
          <div><code>/linkgroup &lt;INVITE_CODE&gt;</code> — Link Telegram group chat</div>
          <div><code>/today</code> — View today’s unlocked Advent door</div>
          <div><code>/submit &lt;text or photo&gt;</code> — Submit challenge answer</div>
          <div><code>/leaderboard</code> — Show group points ranking</div>
        </div>

        <h3 style={{ margin: '0 0 8px', fontSize: '0.98rem', color: '#0e3424' }}>
          Recent Bot Events
        </h3>
        {!telegram?.recentLogs.length ? (
          <p style={{ color: '#6b766d', fontSize: '0.88rem' }}>No bot events recorded yet.</p>
        ) : (
          telegram.recentLogs.map((log) => (
            <div key={log.id} className="submission-item" style={{ padding: '9px 12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                <strong>
                  [{log.direction}] {log.eventType}
                </strong>
                <span
                  style={{
                    fontWeight: 700,
                    color:
                      log.status === 'sent' || log.status === 'received'
                        ? '#11442d'
                        : log.status === 'skipped_unconfigured'
                          ? '#7a5200'
                          : '#8f1622',
                  }}
                >
                  {log.status}
                </span>
              </div>
              <div style={{ fontSize: '0.78rem', color: '#465249', marginTop: 3 }}>
                {log.summary}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
