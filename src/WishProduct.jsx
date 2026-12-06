import { tr, localeTag } from './i18n.js'
import { useState } from 'react'

export default function WishProduct({ item }) {
  const [failed, setFailed] = useState(false)
  return <article className={'item wish-product' + (item.l ? ' with-link' : '')}>
    {item.l && <a className="product-photo" href={item.l} target="_blank" rel="noreferrer" aria-label={tr("Открыть ") + item.t}>
      {item.image && !failed ? <img src={item.image} alt={item.t} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <span>{tr("Фото недоступно")}</span>}
    </a>}
    <div className="product-copy"><b>{item.t}</b>{item.c && <p>{item.c}</p>}
      {item.l && <p className={'product-price' + (!item.price ? ' unavailable' : '')}>{item.price ? `${new Intl.NumberFormat(localeTag(), { maximumFractionDigits: 2 }).format(item.price)} ${item.currency === 'KZT' ? '₸' : item.currency === 'RUB' ? '₽' : item.currency}` : tr("Цена не указана")}</p>}
      {item.l && <details className="product-details"><summary>{tr("Подробнее")}</summary>
        {item.description && <p>{item.description}</p>}
        {item.price && <small>{tr("Цена из карточки товара на момент добавления.")}</small>}
        <a href={item.l} target="_blank" rel="noreferrer">{tr("Открыть в магазине ↗")}</a>
      </details>}
    </div>
  </article>
}

export function ProductImport({ api, onAdd, busy, run }) {
  const [value, setValue] = useState(''), [market, setMarket] = useState('auto'), [product, setProduct] = useState(null)
  const isArticle = /^\d{4,14}$/.test(value.trim())
  const needsStore = isArticle && !['wb', 'ozon'].includes(market)
  return <div className="card product-import"><h2>{tr("Из магазина")}</h2>
    <div className="import-toolbar"><label htmlFor="product-market">{tr("Магазин")}</label><select id="product-market" disabled={busy} value={market} onChange={e => { setMarket(e.target.value); setProduct(null) }}>{[['auto', tr("По ссылке автоматически")], ['kaspi', 'Kaspi'], ['wb', 'Wildberries'], ['ozon', 'Ozon']].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
    <form onSubmit={e => { e.preventDefault(); if (needsStore) return; run(async () => {
      setProduct(null)
      try { setProduct(await api('/products/import', 'POST', { value, market })) }
      catch (error) {
        error.message = tr("К сожалению, продавец ограничил доступ к карточке. Попробуйте ещё раз или добавьте товар вручную.")
        throw error
      }
    }) }}>
      <input required disabled={busy} aria-label={tr("Ссылка или артикул товара")} placeholder={tr("Ссылка или артикул товара")} value={value} onChange={e => { setValue(e.target.value); setProduct(null) }} />
      {isArticle && <fieldset className="article-store"><legend>{tr("Артикул из какого магазина?")}</legend>{[['wb', 'Wildberries'], ['ozon', 'Ozon']].map(([key, label]) => <label key={key}><input type="radio" name="article-store" checked={market === key} disabled={busy} onChange={() => { setMarket(key); setProduct(null) }} /><span>{label}</span></label>)}</fieldset>}
      <button className="btn iv" disabled={busy || needsStore}>{busy ? tr("Загружаем…") : tr("Найти товар")}</button>
    </form>
    {product && <div className="import-preview"><WishProduct item={product} /><form className="product-editor" onSubmit={e => { e.preventDefault(); run(async () => { await onAdd({ ...product, t: product.t.trim() }); setProduct(null); setValue(''); setMarket('auto') }) }}>
      <label>{tr("Название")}<input required maxLength={200} aria-label={tr("Название товара")} value={product.t} onChange={e => setProduct({ ...product, t: e.target.value })} /></label>
      <label>{tr("Описание")}<textarea rows={3} maxLength={1000} aria-label={tr("Описание товара")} value={product.description || ''} onChange={e => setProduct({ ...product, description: e.target.value })} /></label>
      <label>{tr("Ваш комментарий")}<input maxLength={1000} aria-label={tr("Комментарий к товару")} placeholder={tr("Например, размер или цвет")} value={product.c || ''} onChange={e => setProduct({ ...product, c: e.target.value })} /></label>
      <button className="btn" disabled={busy || !product.t.trim()}>{tr("Подтвердить и добавить")}</button>
    </form></div>}
  </div>
}

export function ManualProductFields({ item, onChange }) {
  if (!item.l) return null
  return <>
    <input type="url" placeholder={tr("Ссылка на фото (если магазин недоступен)")} value={item.image || ''} onChange={e => onChange({ ...item, image: e.target.value })} />
    <div className="row"><input type="number" min="0.01" step="0.01" placeholder={tr("Примерная цена")} value={item.price ?? ''} onChange={e => onChange({ ...item, currency: item.currency || 'KZT', price: e.target.value ? Number(e.target.value) : null })} /><select aria-label={tr("Валюта")} value={item.currency || 'KZT'} onChange={e => onChange({ ...item, currency: e.target.value })}><option value="KZT">₸</option><option value="RUB">₽</option></select></div>
  </>
}
