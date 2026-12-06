import { tr, localeTag, getLanguage, setLanguage } from './i18n.js'
import LanguageSetting from './LanguageSetting.jsx'
import DrawPanel from './DrawPanel.jsx'
import GroupProgress from './GroupProgress.jsx'
import GroupSchedule, { Pencil, ProfileGroups } from './GroupSchedule.jsx'
import Character, { CharacterEditor } from './Character.jsx'
import WishlistPanel from './WishlistPanel.jsx'
import GiftExperience, { GiftComposer } from './GiftExperience.jsx'
import GiftSuggestions from './GiftSuggestions.jsx'
import GroupSwitcher from './GroupSwitcher.jsx'
import GroupMembers from './GroupMembers.jsx'
import GiftFunds from './GiftFunds.jsx'
import ProfileAddress from './ProfileAddress.jsx'
import CorporateMode, { LeaveGroup } from './CorporateMode.jsx'
import Onboarding from './Onboarding.jsx'
import { Px } from './Px.jsx'
import { GIFT } from './sprites.js'
import WishProduct, { ProductImport, ManualProductFields } from './WishProduct.jsx'
import { useEffect, useRef, useState } from 'react'
import { startPolling, isTemporaryFailure } from './polling.js'
import { api, login, clearLogin } from './api'
export default function Exchange({ tab, gameOpen, onGameOpen, onGameClose, hero, art, toast, onUpdate, sleigh, onHome, reduceMotion, onReduceMotionChange }) {
  const [booting, setBooting] = useState(true), [flow, setFlow] = useState('')
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const refreshSequence = useRef(0)
  const groupListUpdatedAt = useRef(0)
  const [corporateOpen, setCorporateOpen] = useState(false), [leaving, setLeaving] = useState(false)
  const [authCode, setAuthCode] = useState('')
  const [me, setMe] = useState(null), [groups, setGroups] = useState([]), [gid, setGid] = useState(null)
  const gameFrame = useRef(null)
  const activeGroup = useRef(gid)
  activeGroup.current = gid
  const [g, setG] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const completedChatSetups = useRef(new Set())
  const chatSetupPending = Boolean(g?.owner && g.chat_setup_required && !completedChatSetups.current.has(g.id))
  const [mode, setMode] = useState('santa'), [messages, setMessages] = useState([])

  const [avoid, setAvoid] = useState(''), [editingCharacter, setEditingCharacter] = useState(false)
  const [text, setText] = useState(''), [deleting, setDeleting] = useState(false)
  async function refresh(id = gid, { includeGroups = true } = {}) {
    const request = ++refreshSequence.current
    const [list, value] = await Promise.all([includeGroups ? api('/groups') : Promise.resolve(null), id ? api('/groups/' + id) : Promise.resolve(null)])
    if (request !== refreshSequence.current) return
    if (list) {
      groupListUpdatedAt.current = Date.now()
      setGroups(list.map(item => completedChatSetups.current.has(item.id) ? { ...item, chat_setup_required: false } : item))
    }
    if (value && activeGroup.current === id) {
      if (completedChatSetups.current.has(id)) value.chat_setup_required = false
      setG(value); onUpdate?.()
    }
  }
  async function completedChatSetup(id) {
    const saved = await api(`/groups/${id}`)
    if (saved.chat_setup_required) throw new Error(tr("Настройка ещё не подтверждена сервером. Нажмите «Открыть группу», чтобы повторить проверку."))
    completedChatSetups.current.add(id)
    setG(saved)
    setGroups(list => list.map(item => item.id === id ? { ...item, name: saved.name, chat_setup_required: false } : item))
    onHome?.()
  }
  async function run(fn) {
    if (busy) return
    setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  async function deletedGroup(id, left = false) {
    refreshSequence.current++
    const remaining = groups.filter(item => item.id !== id)
    activeGroup.current = remaining[0]?.id || null
    setG(null); setGroups(remaining); setGid(remaining[0]?.id || null)
    setFlow(remaining.length ? '' : 'choice'); onHome?.()
    toast(left ? tr("Вы покинули группу") : tr("Группа удалена"))
    try {
      const list = await api('/groups')
      setGroups(list); setGid(list[0]?.id || null); setFlow(list.length ? '' : 'choice')
    } catch (e) { setError(e.message) }
  }
  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        await Promise.all([login(), new Promise(resolve => setTimeout(resolve, 800))])
        const [user, list] = await Promise.all([api('/me'), api('/groups')])
        groupListUpdatedAt.current = Date.now()
        if (!active) return
        const launch = window.Telegram?.WebApp?.initDataUnsafe?.start_param || ''
        const target = /^group_(\d+)$/.exec(launch)?.[1] || new URLSearchParams(location.search).get('group')
        const selected = list.find(item => String(item.id) === target) || list.find(item => item.owner && item.chat_setup_required) || list[0]
        setLanguage(user.settings.language || 'ru'); setMe(user); setGroups(list); setGid(selected?.id || null)
        setFlow(list.length ? '' : 'welcome')
        const invite = (!/^group_\d+$/.test(launch) && launch) || new URLSearchParams(location.search).get('join')
        if (invite) {
          const joined = await api('/groups/join', 'POST', { code: invite })
          if (active) { setGid(joined.id); await refresh(joined.id); setFlow('') }
        }
      } catch (e) { if (active) { setError(e.message); setAuthCode(e.code || '') } }
      finally { if (active) setBooting(false) }
    })()
    return () => { active = false }
  }, [])
  useEffect(() => {
    setG(current => current?.id === gid ? current : null)
  }, [gid])
  useEffect(() => {
    if (!gid || chatSetupPending || flow || gameOpen || corporateOpen || leaving || scheduleOpen) return
    const poller = startPolling(() => refresh(gid, { includeGroups: Date.now() - groupListUpdatedAt.current >= 30000 }), {
      enabled: () => !document.hidden && !document.querySelector('dialog[open],.fund-wizard,.corporate-surface') && !document.activeElement?.matches('input,textarea,select,[contenteditable]') && window.getSelection()?.isCollapsed !== false,
      onError: e => { if (!isTemporaryFailure(e)) setError(e.message) },
    })
    return () => poller.stop()
  }, [gid, tab, gameOpen, chatSetupPending, flow, corporateOpen, leaving, scheduleOpen])
  useEffect(() => { if (g) setAvoid(g.avoid) }, [g?.id, g?.avoid])
  useEffect(() => {
    setMessages([])
    if (!gid || !g?.drawn || tab !== 3) return
    let active = true
    const poller = startPolling(async () => {
      const value = await api(`/groups/${gid}/chat/${mode}`)
      if (active) setMessages(value)
    }, { interval: 12000, enabled: () => !document.hidden, onError: e => { if (!isTemporaryFailure(e)) setError(e.message) } })
    return () => { active = false; poller.stop() }
  }, [gid, mode, tab, g?.drawn, g?.round])
  useEffect(() => {
    const postToGame = payload => gameFrame.current?.contentWindow?.postMessage(payload, window.location.origin)
    const loadBoards = async runId => {
      if (!me) { postToGame({ type: 'gnome-game-error', runId, message: tr("Войди в аккаунт, чтобы открыть рейтинг и сохранить рекорд.") }); return }
      try {
        const boards = await api('/game/leaderboards' + (gid ? '?group_id=' + encodeURIComponent(gid) : ''))
        postToGame({ type: 'gnome-game-leaderboards', runId, ...boards })
      } catch (e) {
        postToGame({ type: 'gnome-game-error', runId, message: e.message })
      }
    }
    const receive = async event => {
      if (event.origin !== window.location.origin || event.source !== gameFrame.current?.contentWindow) return
      const data = event.data
      if (!data || typeof data !== 'object') return
      if (data.type === 'gnome-game-ready') return loadBoards(data.runId || 'menu')
      if (data.type !== 'gnome-game-score' || !Number.isSafeInteger(data.score) || !Number.isSafeInteger(data.gifts) || !Number.isSafeInteger(data.distance)) return
      const runId = data.runId || 'latest'
      try {
        if (!me) throw new Error(tr("Вход ещё загружается. Подожди немного и открой рекорды ещё раз."))
        const boards = await api('/game/scores', 'POST', { score: data.score, gifts: data.gifts, distance: data.distance, group_id: gid || null })
        postToGame({ type: 'gnome-game-leaderboards', runId, ...boards })
      } catch (e) {
        postToGame({ type: 'gnome-game-error', runId, message: e.message })
      }
    }
    window.addEventListener('message', receive)
    if (me && gameOpen) loadBoards('menu')
    return () => window.removeEventListener('message', receive)
  }, [gid, me, tab, gameOpen])
  const mutate = (path, method = 'POST', data) => run(async () => { await api(`/groups/${gid}${path}`, method, path.startsWith('/status/') ? { ...data, round: g.round } : data); await refresh(); toast(tr("Сохранено")) })
  const wish = (items, value = avoid) => mutate('/wishlist', 'PUT', { items, avoid: value })
  const date = value => new Date(value).toLocaleString(localeTag(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const wishes = items => items.length ? items.map((i, k) => <WishProduct key={k} item={i} />) : <p className="sub">{tr("Пока пусто")}</p>
  if (gameOpen) return <div className="game-surface"><iframe ref={gameFrame} className="game-frame" src={"/game/index.html?lang=" + getLanguage()} title={tr("Щелкунчик: Снежный экспресс")} allow="autoplay" /><button type="button" className="game-close" aria-label={tr("Закрыть игру")} title={tr("Закрыть игру")} onClick={onGameClose}>×</button></div>
  if (booting || !me || flow || (!groups.length && !gid)) return <Onboarding initialStep={flow || 'choice'} loading={booting} authenticated={Boolean(me)} authError={error} authCode={authCode} welcome={flow === 'welcome'} canClose={groups.length > 0} onClose={() => setFlow('')} onComplete={async id => { setGid(id); await refresh(id); setFlow(''); onHome?.() }} />
  if (chatSetupPending) return <Onboarding key={`chat-setup-${g.id}`} setupGroup={g} onComplete={completedChatSetup} />
  return <div className="exchange">
    {g && scheduleOpen && <GroupSchedule group={g} onClose={() => setScheduleOpen(false)} onSaved={refresh} />}
    {g && corporateOpen && <CorporateMode group={g} onClose={() => { setCorporateOpen(false); refresh().catch(e => setError(e.message)) }} onDone={() => { setCorporateOpen(false); refresh().catch(e => setError(e.message)) }} />}
    {g && leaving && <LeaveGroup group={g} currentUserId={me.id} onClose={() => setLeaving(false)} onLeft={async id => { setLeaving(false); await deletedGroup(id, true) }} />}
    {error && <div role="alert" className="ban">{error}</div>}
    {!me ? <>{hero('Gnome Alone', tr("Вход через Telegram"), art)}<p className="sub">{busy ? tr("Подключаемся…") : tr("Откройте Mini App из вашего бота. Для локальной разработки включите DEV_AUTH в .env.")}</p><button className="btn" onClick={() => location.reload()}>{tr("Повторить")}</button></> : <>
    {groups.length > 0 && <GroupSwitcher groups={groups} selected={gid} onSelect={setGid} onOpen={setFlow} />}
    {g && (tab === 0 || tab === 2) && <GiftFunds key={g.id} group={g} currentUserId={me.id} recipientMode={tab === 2} />}
    {!g && <div className="card" role="status">{tr("Загружаем группу…")}</div>}
    {g && tab === 0 && <>
      {g.drawn && <div className="ban draw-complete-banner"><span>{tr("Жеребьёвка проведена")}</span><time>{g.drawn_at ? new Date(g.drawn_at).toLocaleString(localeTag()) : ''}</time></div>}
      {hero(<span className="candy-title">{g.name}</span>, tr("Тайный Санта"), art)}
      {!g.owner && g.chat_setup_required && <div className="card" role="status">{tr("Организатор ещё настраивает бюджет и даты обмена. Ваше место в группе уже сохранено.")}</div>}
      {g.telegram_chat && <p className="sub">{tr("Из Telegram-чата добавлено:") + " "}{g.chat_members_known}{g.chat_member_count > 0 ? tr(" · в чате около {0} участников", [g.chat_member_count]) : ''}{tr(". Молчавшим участникам достаточно один раз написать в чате до жеребьёвки.")}</p>}
      {!g.chat_setup_required && <div className="card row group-dates">{g.owner && !g.revealed && <button type="button" className="schedule-edit" aria-label={tr("Изменить даты жеребьёвки и вручения")} onClick={() => setScheduleOpen(true)}><Pencil /></button>}<div className="stat"><b>{g.budget.toLocaleString(localeTag())} ₸</b><span>{tr("бюджет")}</span></div><div className="stat"><b>{g.drawn ? (g.drawn_at ? date(g.drawn_at) : tr("Проведена")) : date(g.draw_at)}</b><span>{g.drawn ? tr("жеребьёвка проведена") : tr("жеребьёвка")}</span></div><div className="stat"><b>{date(g.gift_at)}</b><span>{tr("вручение")}</span></div></div>}
      <GroupProgress group={g} onRefresh={refresh} />
      {sleigh?.(g)}
      <GroupMembers key={'members:' + g.id} group={g} currentUserId={me.id} onChanged={refresh} onDeleted={deletedGroup} gameButton={<button type="button" className="home-game-button" aria-label={tr("Играть в Снежный экспресс")} title={tr("Снежный экспресс")} onClick={onGameOpen}><Px m={GIFT} s={2} /></button>} />
      <button className="btn iv" onClick={() => run(async () => { await navigator.clipboard.writeText(g.code); toast(tr("Код скопирован")) })}>{tr("Код:") + " "}{g.code}</button>
      <button className="btn ol" onClick={() => run(async () => { await navigator.clipboard.writeText(`${location.origin}/?join=${g.code}`); toast(tr("Ссылка скопирована")) })}>{tr("Скопировать ссылку")}</button>
      {g.owner && !g.drawn && !g.chat_setup_required && <DrawPanel group={g} onRefresh={refresh} />}



    </>}
    {g && tab === 1 && <>{hero(tr("Вишлист"), tr("Что хочу получить"), art)}<WishlistPanel key={g.id} group={g} ownerId={me.id} avoid={avoid} setAvoid={setAvoid} saveAvoid={() => wish(g.wishlist)} onSave={async items => { await api(`/groups/${gid}/wishlist`, 'PUT', { items, avoid }); await refresh(); toast(tr("Сохранено")) }} /></>}

    {g && tab === 2 && <>{hero(g.recipient?.name || tr("Твой получатель"), g.drawn ? tr("Сохрани это в секрете") : tr("Появится после жеребьёвки"), g.recipient ? <Character value={g.recipient.character} size={64} /> : art)}{g.recipient && <><GiftComposer key={g.id + ':' + g.round} group={g} onSent={refresh} /><div className="ban">{tr("Вручение:") + " "}{date(g.gift_at)}</div><h2>{tr("Вишлист")}</h2><div className="card">{wishes(g.recipient.wishlist)}<div className="item"><b>{tr("Не дарить")}</b><p>{g.recipient.avoid || tr("Не указано")}</p></div></div><GiftSuggestions groupId={g.id} budget={g.budget} /><button className="btn" disabled={busy || g.revealed} onClick={() => mutate('/status/bought', 'PUT', { value: !g.recipient.bought })}>{g.recipient.bought ? tr("✓ Подарок куплен — отменить") : tr("Отметить: подарок куплен")}</button><h2>{tr("Мой подарок")}</h2><div className="ban">{g.received ? tr("DELIVERED TO THE FACTORY") : g.revealed ? tr("Завершите историю вручения, чтобы получить подарок") : tr("Получение откроется после анонса подарков")}</div></>}</>}
    {g && tab === 3 && <section className="chat-screen">{hero(tr("Чат"), tr("Имя Санты скрыто"), art)}{g.drawn ? <><div className="sw">{[['santa', tr("Мой Санта")], ['gift', tr("Мой получатель")]].map(([m, label]) => <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{label}</button>)}</div><div className="msgs" aria-live="polite">{messages.map(m => <div key={m.id} className={'m ' + m.w}><small>{m.w === 'me' ? tr("Ты") : mode === 'santa' ? tr("Твой Санта") : tr("Получатель")}</small>{m.t}</div>)}</div><form className="chat-compose" onSubmit={e => { e.preventDefault(); run(async () => { const sentText = text.trim(); if (!sentText) return; await api(`/groups/${gid}/chat/${mode}`, 'POST', { text: sentText, round: g.round }); setText(''); const sentBox = document.querySelector('.chat-compose textarea'); if (sentBox) sentBox.style.height = ''; setMessages(await api(`/groups/${gid}/chat/${mode}`)) }) }}><textarea required maxLength={4000} rows={1} placeholder={tr("Сообщение")} value={text} onChange={e => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px' }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form.requestSubmit() } }} /><button className="btn" disabled={busy || !text.trim()}>{tr("Отправить")}</button></form></> : <div className="card">{tr("Чат откроется после жеребьёвки")}</div>}</section>}
    {tab === 4 && <>{hero(me.name, me.username ? '@' + me.username : me.telegram_linked ? 'Telegram' : tr("Local preview"), <button className="character-edit" aria-label={tr("Edit character")} onClick={() => setEditingCharacter(true)}><Character value={me.character} size={76} /><span aria-hidden="true">&#9998;</span></button>)}<LanguageSetting value={me.settings.language} onSaved={language => setMe(current => ({ ...current, settings: { ...current.settings, language } }))} /><ProfileAddress key={me.id} /><ProfileGroups groups={groups} selected={gid} group={g} onSelect={setGid} onLeave={() => setLeaving(true)} />{g && <div className="corporate-profile-actions">{g.owner && !g.drawn && <button className="btn ol" onClick={() => setCorporateOpen(true)}>{tr("Импорт участников CSV / Excel")}</button>}</div>}<h2>{tr("Настройки")}</h2><div className="card"><div className="tog">{tr("Уведомления: жеребьёвка")}<button aria-label={tr("Уведомления: жеребьёвка")} className={me.settings.d ? 'on' : ''} onClick={() => run(async () => { const settings = { ...me.settings, d: !me.settings.d }; await api('/me/settings', 'PUT', settings); setMe(current => ({ ...current, settings: { ...settings, language: current.settings.language } })) })} /></div>{[['m', tr("Новое сообщение")], ['r', tr("Дата вручения")]].map(([key, label]) => <div className="tog" key={key}>{label}<button aria-label={label} className={me.settings[key] ? 'on' : ''} onClick={() => run(async () => { const settings = { ...me.settings, [key]: !me.settings[key] }; await api('/me/settings', 'PUT', settings); setMe(current => ({ ...current, settings: { ...settings, language: current.settings.language } })) })} /></div>)}<div className="tog">{tr("Убрать анимацию")}<button aria-label={tr("Убрать анимацию")} aria-pressed={reduceMotion} className={reduceMotion ? 'on' : ''} onClick={() => onReduceMotionChange(!reduceMotion)} /></div><p className="sub">{tr("Отключает движение на сайте, чтобы он работал плавнее.")}</p></div>{g?.owner && <DrawPanel group={g} onRefresh={refresh} onlyRedraw />}<button className="btn ol" onClick={() => setDeleting(!deleting)}>{tr("Удалить аккаунт")}</button>{deleting && <div className="card"><p>{tr("Удалить профиль, вишлист и ваши сообщения?")}</p><button className="btn" disabled={busy} onClick={() => run(async () => { await api('/me', 'DELETE'); clearLogin(); setMe(null); setG(null); setGroups([]); setError(tr("Аккаунт удалён")) })}>{tr("Подтвердить удаление")}</button></div>}</>}
    </>}
    {g && (tab === 0 || tab === 2) && <GiftExperience key={g.id + ':' + g.round} group={g} onOpened={refresh} />}
    {editingCharacter && <CharacterEditor value={me.character} onClose={() => setEditingCharacter(false)} onSave={async value => { const saved = await api('/me/character', 'PUT', value); setMe({ ...me, character: saved }); await refresh() }} />}
  </div>
}
