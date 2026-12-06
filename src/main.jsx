import { createRoot } from 'react-dom/client'
import { useSyncExternalStore } from 'react'
import { getLanguage, subscribeLanguage } from './i18n.js'
import App from './App.jsx'
import './styles.css'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/inter/800.css'
import '@fontsource/press-start-2p/400.css'
import './onboarding.css'
import './refinements.css'
import './characters.css'
import './exchange-cycle.css'

window.Telegram?.WebApp?.ready()
function LocalizedApp() {
  const language = useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage)
  return <App language={language} />
}
createRoot(document.getElementById('root')).render(<LocalizedApp />)
