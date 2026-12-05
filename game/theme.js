import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/press-start-2p/400.css'
import './theme.css'
import { glassify } from '../src/glass.js'

const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
svg.id = 'gf'
svg.setAttribute('width', '0'); svg.setAttribute('height', '0')
svg.style.position = 'absolute'
svg.setAttribute('aria-hidden', 'true')
document.body.append(svg)
// Reuse the app's real displacement maps without registering gesture handlers
// or running an extra animation loop while the canvas game is playing.
let frame
const refresh = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(glassify) }
const observer = new MutationObserver(refresh)
document.querySelectorAll('.screen').forEach(screen => observer.observe(screen, { attributes: true, attributeFilter: ['class'] }))
window.addEventListener('resize', refresh)
refresh()
