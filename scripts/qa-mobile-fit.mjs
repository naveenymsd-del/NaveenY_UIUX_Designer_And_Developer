// Phone / tablet fit, end to end, at many screen sizes: the welcome sheet (every section
// scrolled through), the hero, and the city HUD. For each it checks that nothing
// overlaps, nothing runs off the side, and that "forward" walks up the avenue
// (away from the camera, toward the places). Screenshots: qa-screens/fit-<w>x<h>-*.png
// Usage: node scripts/qa-mobile-fit.mjs [baseUrl] [--only=390x844]
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const args = process.argv.slice(2)
const base = args.find((a) => !a.startsWith('--')) ?? 'http://localhost:5173'
const only = args.find((a) => a.startsWith('--only='))?.slice(7)
const SIZES = [
  [320, 568], // iPhone SE (1st)
  [360, 740], // Android small
  [375, 667], // iPhone 8 / SE 2-3
  [390, 844], // iPhone 12-15
  [414, 896], // iPhone 11 / XR
  [430, 932], // iPhone Pro Max
  [568, 320], // phone landscape
  [844, 390], // phone landscape
  [932, 430], // Pro Max landscape
  [768, 1024], // iPad mini
  [820, 1180], // iPad Air
].filter(([w, h]) => !only || only === `${w}x${h}`)

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11'] })
const problems = []
const expect = (ok, msg) => { if (!ok) problems.push(msg); console.log(`${ok ? '✓' : '✗'} ${msg}`) }

/** pairwise overlaps of the visible boxes matched by these selectors (each selector may match several) */
function overlaps(page, selectors, tol = 2) {
  return page.evaluate(({ selectors, tol }) => {
    const vis = (el) => {
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) return null
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity < 0.05) return null
      for (let p = el.parentElement; p; p = p.parentElement) {
        const ps = getComputedStyle(p)
        if (ps.visibility === 'hidden' || +ps.opacity < 0.05) return null
      }
      // only the part a scrolling (clipping) ancestor lets through is on screen
      let c = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
      for (let p = el.parentElement; p; p = p.parentElement) {
        const ps = getComputedStyle(p)
        if (/(auto|scroll|hidden)/.test(ps.overflowY) || /(auto|scroll|hidden)/.test(ps.overflowX)) {
          const pr = p.getBoundingClientRect()
          c = { left: Math.max(c.left, pr.left), top: Math.max(c.top, pr.top), right: Math.min(c.right, pr.right), bottom: Math.min(c.bottom, pr.bottom) }
        }
      }
      if (c.right - c.left < 1 || c.bottom - c.top < 1) return null
      return c
    }
    const boxes = []
    for (const sel of selectors) document.querySelectorAll(sel).forEach((el, i) => { const r = vis(el); if (r) boxes.push({ name: `${sel}${i ? `#${i}` : ''}`, r, el }) })
    const out = []
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], c = boxes[j]
      if (a.el.contains(c.el) || c.el.contains(a.el)) continue
      const w = Math.min(a.r.right, c.r.right) - Math.max(a.r.left, c.r.left)
      const h = Math.min(a.r.bottom, c.r.bottom) - Math.max(a.r.top, c.r.top)
      if (w > tol && h > tol) out.push(`${a.name} × ${c.name} (${Math.round(w)}×${Math.round(h)})`)
    }
    return out
  }, { selectors, tol })
}
/** elements (inside root) that stick out past the screen's left/right edge */
function offscreen(page, root) {
  return page.evaluate((root) => {
    const vw = document.documentElement.clientWidth
    const out = []
    const scrollerX = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true } return false }
    document.querySelectorAll(`${root} *`).forEach((el) => {
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) return
      if (el.closest('.wl-markers, .wl-route, svg')) return
      if (scrollerX(el)) return
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.position === 'fixed') return
      if (r.right > vw + 1 || r.left < -1) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} [${Math.round(r.left)}..${Math.round(r.right)}]`)
    })
    return [...new Set(out)].slice(0, 6)
  }, root)
}

for (const [w, h] of SIZES) {
  const tag = `${w}x${h}`
  console.log(`\n── ${tag} ──`)
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const shot = (n) => p.screenshot({ path: `qa-screens/fit-${tag}-${n}.png` })
  await p.goto(`${base}/street?debug&onboarding=on&mode=day`)
  await p.waitForSelector('.wl.is-ready', { timeout: 120000 })
  await sleep(2200)
  await shot('1-welcome')

  // ── welcome: the sections never overlap, in any scroll position ──
  const WL = ['.wl-head h1', '.wl-head #wl-lead', '.wl-head .ui-classic-link', '.wl-dests', '.wl-dest', '.wl-ai', '.wl-features', '.wl-controls', '.wl-never', '.wl-foot']
  const sheetScroll = await p.evaluate(() => { const s = document.querySelector('.wl-sheet'); return s ? s.scrollHeight - s.clientHeight : 0 })
  const steps = Math.max(1, Math.ceil(sheetScroll / (h * 0.4)))
  const seen = new Set()
  for (let i = 0; i <= steps; i++) {
    await p.evaluate((f) => { const s = document.querySelector('.wl-sheet'); if (s) s.scrollTop = (s.scrollHeight - s.clientHeight) * f }, i / steps)
    await sleep(150)
    // the sticky footer sits over the scrolling content by design: check it against the static parts only
    for (const o of await overlaps(p, WL.filter((s) => s !== '.wl-foot'))) seen.add(o)
    if (i === steps) await shot('2-welcome-bottom')
  }
  expect(seen.size === 0, `${tag} welcome: no overlapping sections${seen.size ? ' — ' + [...seen].join(', ') : ''}`)
  const off = await offscreen(p, '.wl')
  expect(off.length === 0, `${tag} welcome: nothing off the side${off.length ? ' — ' + off.join(', ') : ''}`)
  const hdr = await overlaps(p, ['.wl-head', '.wl-sheet'])
  expect(hdr.length === 0, `${tag} welcome: header clear of the sheet${hdr.length ? ' — ' + hdr.join(', ') : ''}`)
  // the city preview (stage) between header and sheet must be visible
  const stageH = await p.evaluate(() => document.querySelector('.wl-stage')?.getBoundingClientRect().height ?? 0)
  expect(w >= 900 || stageH >= 90, `${tag} welcome: the city preview is visible (${Math.round(stageH)}px)`)

  // ── hero ──
  await p.locator('.wl-enter').click()
  await p.waitForSelector('.ui-intro__skip', { timeout: 30000 }).catch(() => {})
  await sleep(500)
  await p.getByRole('button', { name: 'Skip intro' }).click().catch(() => {})
  await p.waitForSelector('.ui-intro.is-hero', { timeout: 30000 })
  await sleep(2000)
  await shot('3-hero')
  const heroO = await overlaps(p, ['.ui-bubble', '.ui-intro h1', '.ui-intro p', '.ui-intro .ui-btn', '.ui-intro .ui-classic-link', '.ui-top__right > *'])
  expect(heroO.length === 0, `${tag} hero: no overlaps${heroO.length ? ' — ' + heroO.join(', ') : ''}`)
  const heroOff = await offscreen(p, '.ui-intro')
  expect(heroOff.length === 0, `${tag} hero: nothing off the side${heroOff.length ? ' — ' + heroOff.join(', ') : ''}`)

  // ── the city ──
  await p.getByRole('button', { name: 'Start exploring' }).click()
  await p.waitForSelector('.ui-mobile.is-visible, .ui-joystick', { timeout: 30000 }).catch(() => {})
  await sleep(4800)
  await shot('4-city')
  const HUD = ['.ui-bubble', '.ui-top__left > *', '.ui-top__right > *', '.ui-minimap.is-visible', '.ui-tips.is-visible .ui-tips__card', '.ui-joystick', '.ag-launcher', '.ag-caption', '.ui-journey-chip.is-visible', '.ui-status']
  const hudO = await overlaps(p, HUD)
  expect(hudO.length === 0, `${tag} city HUD: no overlaps${hudO.length ? ' — ' + hudO.join(', ') : ''}`)
  // forward = up the avenue (north, -z), away from the camera
  const s0 = await p.evaluate(() => window.__mindscape)
  await p.keyboard.down('w')
  await sleep(1600)
  await p.keyboard.up('w')
  await sleep(400)
  const s1 = await p.evaluate(() => window.__mindscape)
  const dz = s1.z - s0.z
  expect(dz < -0.5 && Math.abs(s1.x - s0.x) < Math.abs(dz) * 0.5, `${tag} forward walks up the avenue toward the places (Δz ${dz.toFixed(2)}, Δx ${(s1.x - s0.x).toFixed(2)})`)
  await shot('5-walked')

  // ── the AI Guide sheet ──
  await p.evaluate(() => document.querySelector('.ui-tips__close')?.click())
  await sleep(300)
  await p.locator('.ui-voice__fab').tap()
  await sleep(700)
  const sheetBox = await p.evaluate(() => { const r = document.querySelector('.ui-voice__sheet')?.getBoundingClientRect(); return r && { t: r.top, b: r.bottom, l: r.left, r: r.right } })
  expect(!!sheetBox && sheetBox.t >= 0 && sheetBox.b <= h + 1 && sheetBox.l >= -1 && sheetBox.r <= w + 1, `${tag} AI sheet inside the screen ${JSON.stringify(sheetBox && Object.fromEntries(Object.entries(sheetBox).map(([k, v]) => [k, Math.round(v)])))}`)
  const sheetOff = await offscreen(p, '.ui-voice__sheet')
  expect(sheetOff.length === 0, `${tag} AI sheet: nothing off the side${sheetOff.length ? ' — ' + sheetOff.join(', ') : ''}`)
  const sheetO = await overlaps(p, ['.ui-voice__sheet', '.ui-top__left > *', '.ui-top__right > *'])
  expect(sheetO.length === 0, `${tag} AI sheet clear of the header${sheetO.length ? ' — ' + sheetO.join(', ') : ''}`)
  await shot('6-ai-sheet')
  await p.getByRole('button', { name: 'Collapse the AI guide' }).click().catch(() => {})
  await sleep(500)

  // ── the menu ──
  await p.getByRole('button', { name: 'Open menu' }).click()
  await sleep(900)
  const menuOff = await offscreen(p, '.ui-menu.is-open')
  expect(menuOff.length === 0, `${tag} menu: nothing off the side${menuOff.length ? ' — ' + menuOff.join(', ') : ''}`)
  const menuFits = await p.evaluate(() => { const pnl = document.querySelector('.ui-menu__panel'); if (!pnl) return null; const r = pnl.getBoundingClientRect(); return r.top >= -1 && r.bottom <= innerHeight + 1 })
  expect(menuFits !== false, `${tag} menu panel inside the screen`)
  const itemO = await overlaps(p, ['.ui-explore__item', '.ui-menu-btn'])
  expect(itemO.length === 0, `${tag} menu: items don't overlap${itemO.length ? ' — ' + itemO.join(', ') : ''}`)
  await shot('7-menu')
  await p.keyboard.press('Escape')
  await sleep(500)
  expect(errors.length === 0, `${tag} no page errors${errors.length ? ' — ' + errors.join(' | ') : ''}`)
  await ctx.close()
}
await b.close()
console.log(problems.length ? `\n${problems.length} problem(s):\n- ${problems.join('\n- ')}` : '\nall good')
process.exit(problems.length ? 1 : 0)
