import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { tr, setLanguage, getLanguage, localeTag, subscribeLanguage } from '../src/i18n.js'
import catalog from '../backend/data/locales.json' with { type: 'json' }

const markers = text => [...text.matchAll(/\{\d+\}/g)].map(m => m[0]).sort()
for (const [source, translations] of Object.entries(catalog)) {
  for (const language of ['en', 'kk']) {
    assert.ok(translations[language], `${language}: missing ${source}`)
    assert.deepEqual(markers(translations[language]), markers(source), `${language}: placeholders in ${source}`)
  }
}
let changes = 0
const stop = subscribeLanguage(() => changes++)
setLanguage('en')
assert.equal(getLanguage(), 'en')
assert.equal(tr('Профиль'), 'Profile')
assert.equal(localeTag(), 'en-US')
assert.equal(tr('Глава {0} из 3', [2]), 'Chapter 2 of 3')
assert.equal(tr('В «Профиль» изменились даты обмена. Новое расписание уже в приложении.'), 'Exchange dates changed in «Профиль». The updated schedule is in the app.')
assert.equal(tr('Вас пригласили в группу «{0}»! Откройте фабрику и заполните вишлист.\n{1}', ['Профиль', 'https://t.me/bot']), 'You are invited to «Профиль»! Open the factory and fill in your wishlist.\nhttps://t.me/bot', 'user-controlled names must not be translated')
setLanguage('kk')
assert.equal(tr('Профиль'), 'Профиль')
assert.equal(tr('Жеребьёвка'), 'Жеребе')
assert.equal(localeTag(), 'kk-KZ')
for (const exception of ['HO HO HO', 'HOHO', 'HAPPY NEW YEAR', 'DEDMOROZ', 'SANTA CLAUS', 'ON MY WAY']) assert.equal(tr(exception), exception)
const game = await readFile(new URL('../game/index.html', import.meta.url), 'utf8')
assert.ok(game.includes('data-i18n='), 'game labels need explicit translation markers')
const deer = await readFile(new URL('../src/DeerProgress.jsx', import.meta.url), 'utf8')
assert.ok(!deer.includes('tr("HAPPY NEW YEAR")'), 'confetti must stay untouched')
setLanguage('ru'); stop()
assert.equal(changes, 3)
console.log(`Localization passed: ${Object.keys(catalog).length} bilingual messages, placeholders, language switching, dates and protected phrases.`)
