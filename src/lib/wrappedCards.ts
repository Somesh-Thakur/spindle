// Spindle Wrapped's share cards: 1080×1920 story images drawn on a canvas, so they
// look the same everywhere and save as a PNG. The summary card is drawStats
// (lib/storyCard.ts); these are the others. Covers that can't be drawn (a host
// that refuses) just leave the space empty instead of breaking the card.
import type { ArtistCard, Personality, WrappedData } from './wrapped'
import { alpha, background, brand, circle, fillLines, fontsReady, loadArt, loadBrand, record, roundRect, SANS, shade, STORY_H, STORY_W, wrap } from './storyCard'

export type WrappedCardKind = 'song' | 'artist' | 'personality' | 'receipt'

const ink = '#ffffff'

function kicker(ctx: CanvasRenderingContext2D, text: string, y: number) {
  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.globalAlpha = 0.78
  ctx.font = `700 32px ${SANS}`
  ctx.fillText(text.toUpperCase(), STORY_W / 2, y)
  ctx.globalAlpha = 1
}

/** The biggest size up to `size` at which every word fits in `width`, so a long word shrinks instead of splitting. */
function fitSize(ctx: CanvasRenderingContext2D, text: string, size: number, width: number) {
  ctx.font = `800 ${size}px Anybody, ${SANS}`
  const widest = Math.max(0, ...text.split(/\s+/).map((w) => ctx.measureText(w).width))
  return widest > width ? Math.floor((size * width) / widest) : size
}

function big(ctx: CanvasRenderingContext2D, text: string, y: number, size = 92, maxLines = 2) {
  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  size = fitSize(ctx, text, size, 940)
  ctx.font = `800 ${size}px Anybody, ${SANS}`
  return fillLines(ctx, wrap(ctx, text, 940, maxLines), STORY_W / 2, y, size * 1.02)
}

function line(ctx: CanvasRenderingContext2D, text: string, y: number, size = 42, opacity = 0.82, maxLines = 2) {
  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.globalAlpha = opacity
  ctx.font = `500 ${size}px ${SANS}`
  const end = fillLines(ctx, wrap(ctx, text, 900, maxLines), STORY_W / 2, y, size * 1.3)
  ctx.globalAlpha = 1
  return end
}

async function songCard(ctx: CanvasRenderingContext2D, w: WrappedData, period: string) {
  const top = w.topSongs[0]
  const img = await loadArt(top?.track.art)
  background(ctx, '#160c2c', '#ff3b5c')
  kicker(ctx, `My number one song · ${period}`, 170)
  record(ctx, img, STORY_W / 2, 700, 720)
  let y = big(ctx, top?.track.title ?? '', 1130, 84)
  y = line(ctx, top?.track.artist ?? '', y + 16, 46, 0.85, 1)
  line(ctx, `Played ${top?.count ?? 0} ${top?.count === 1 ? 'time' : 'times'}`, y + 30, 40, 0.7)
}

async function artistCard(ctx: CanvasRenderingContext2D, a: ArtistCard, period: string) {
  const img = await loadArt(a.art)
  background(ctx, '#120a22', a.tier.color)
  kicker(ctx, `My top artist · ${period}`, 150)
  // The card itself.
  const x = 150
  const y = 260
  const cw = STORY_W - 300
  const ch = 1300
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.5)'
  ctx.shadowBlur = 60
  ctx.shadowOffsetY = 30
  roundRect(ctx, x, y, cw, ch, 48)
  const g = ctx.createLinearGradient(x, y, x + cw, y + ch)
  g.addColorStop(0, shade(a.tier.color, 0.55))
  g.addColorStop(1, '#0c0a14')
  ctx.fillStyle = g
  ctx.fill()
  ctx.restore()
  roundRect(ctx, x + 10, y + 10, cw - 20, ch - 20, 40)
  ctx.lineWidth = 6
  ctx.strokeStyle = a.tier.color
  ctx.stroke()
  // Tier badge
  ctx.font = `800 34px ${SANS}`
  const badge = a.tier.name.toUpperCase()
  const bw = ctx.measureText(badge).width + 60
  roundRect(ctx, STORY_W / 2 - bw / 2, y + 50, bw, 64, 32)
  ctx.fillStyle = a.tier.color
  ctx.fill()
  ctx.fillStyle = '#0c0a14'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(badge, STORY_W / 2, y + 83)
  circle(ctx, img, STORY_W / 2, y + 400, 230)
  ctx.fillStyle = ink
  ctx.textBaseline = 'top'
  const nameSize = fitSize(ctx, a.name, 76, cw - 100)
  ctx.font = `800 ${nameSize}px Anybody, ${SANS}`
  const end = fillLines(ctx, wrap(ctx, a.name, cw - 100, 2), STORY_W / 2, y + 680, nameSize * 1.05)
  // Stats grid
  const stats: [string, string][] = [
    ['Minutes', a.minutes.toLocaleString()],
    ['Plays', a.plays.toLocaleString()],
    ['Since', new Date(a.firstPlayed).toLocaleDateString([], { month: 'short', year: 'numeric' })],
  ]
  stats.forEach(([k, v], i) => {
    const cx = x + (cw / 3) * (i + 0.5)
    ctx.globalAlpha = 0.65
    ctx.font = `600 28px ${SANS}`
    ctx.fillText(k.toUpperCase(), cx, end + 50)
    ctx.globalAlpha = 1
    ctx.font = `800 50px ${SANS}`
    ctx.fillText(v, cx, end + 92)
  })
  if (a.topTrack) {
    ctx.globalAlpha = 0.75
    ctx.font = `500 34px ${SANS}`
    fillLines(ctx, wrap(ctx, `Favourite: ${a.topTrack.title}`, cw - 120, 1), STORY_W / 2, y + ch - 110, 40)
    ctx.globalAlpha = 1
  }
}

function personalityCard(ctx: CanvasRenderingContext2D, p: Personality, w: WrappedData, period: string) {
  background(ctx, p.colors[0], p.colors[1])
  // Concentric grooves behind the name.
  ctx.save()
  ctx.strokeStyle = alpha(p.colors[1], 0.35)
  for (let r = 120; r < 900; r += 46) {
    ctx.lineWidth = r % 92 === 0 ? 3 : 1.5
    ctx.beginPath()
    ctx.arc(STORY_W / 2, 820, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
  kicker(ctx, `My listening type · ${period}`, 200)
  big(ctx, p.name, 700, 120)
  line(ctx, p.line, 1000, 44, 0.88, 3)
  ctx.globalAlpha = 0.7
  ctx.font = `600 36px ${SANS}`
  ctx.fillText(`${w.minutes.toLocaleString()} minutes · ${w.artists.toLocaleString()} artists · ${w.songs.toLocaleString()} songs`, STORY_W / 2, 1300)
  ctx.globalAlpha = 1
}

function receiptCard(ctx: CanvasRenderingContext2D, w: WrappedData, period: string, name: string) {
  background(ctx, '#1b1026', '#ffb020')
  const x = 120
  const pw = STORY_W - 240
  const y = 150
  const songs = w.topSongs.slice(0, 10)
  const ph = 300 + songs.length * 86 + 330
  // Paper with a torn bottom edge.
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.45)'
  ctx.shadowBlur = 50
  ctx.shadowOffsetY = 24
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + pw, y)
  ctx.lineTo(x + pw, y + ph)
  for (let i = 0; i <= 24; i++) ctx.lineTo(x + pw - (pw / 24) * i, y + ph + (i % 2 ? 18 : 0))
  ctx.closePath()
  ctx.fillStyle = '#f6f1e7'
  ctx.fill()
  ctx.restore()
  const mono = `"Courier New", Consolas, monospace`
  const paperInk = '#1d1a22'
  ctx.fillStyle = paperInk
  ctx.textBaseline = 'top'
  ctx.textAlign = 'center'
  ctx.font = `800 64px Anybody, ${SANS}`
  ctx.fillText('SPINDLE', STORY_W / 2, y + 60)
  ctx.font = `600 30px ${mono}`
  ctx.fillText(`${name ? `${name.toUpperCase()} · ` : ''}${period.toUpperCase()}`, STORY_W / 2, y + 145)
  ctx.fillText('- - - - - - - - - - - - - - - - - - - -', STORY_W / 2, y + 200)
  let ry = y + 260
  ctx.font = `600 32px ${mono}`
  songs.forEach((s, i) => {
    ctx.textAlign = 'left'
    const label = wrap(ctx, `${String(i + 1).padStart(2, '0')} ${s.track.title}`, pw - 250, 1)[0]
    ctx.fillText(label, x + 50, ry)
    ctx.textAlign = 'right'
    ctx.fillText(`${s.count}x`, x + pw - 50, ry)
    ctx.globalAlpha = 0.78
    ctx.textAlign = 'left'
    ctx.font = `600 26px ${mono}`
    ctx.fillText(wrap(ctx, `   ${s.track.artist}`, pw - 250, 1)[0], x + 50, ry + 38)
    ctx.globalAlpha = 1
    ctx.font = `600 32px ${mono}`
    ry += 86
  })
  ctx.textAlign = 'center'
  ctx.fillText('- - - - - - - - - - - - - - - - - - - -', STORY_W / 2, ry + 10)
  ctx.textAlign = 'left'
  ctx.font = `800 40px ${mono}`
  ctx.fillText('TOTAL', x + 50, ry + 70)
  ctx.textAlign = 'right'
  ctx.fillText(`${w.minutes.toLocaleString()} MIN`, x + pw - 50, ry + 70)
  ctx.font = `600 30px ${mono}`
  ctx.textAlign = 'left'
  ctx.fillText(`ARTISTS ${w.artists}`, x + 50, ry + 140)
  ctx.textAlign = 'right'
  ctx.fillText(`PLAYS ${w.plays.toLocaleString()}`, x + pw - 50, ry + 140)
  ctx.textAlign = 'center'
  ctx.fillText('THANK YOU FOR LISTENING', STORY_W / 2, ry + 220)
}

export async function drawWrappedCard(canvas: HTMLCanvasElement, kind: WrappedCardKind, w: WrappedData, period: string, name: string) {
  const [icon] = await Promise.all([loadBrand(), fontsReady()])
  canvas.width = STORY_W
  canvas.height = STORY_H
  const ctx = canvas.getContext('2d')!
  if (kind === 'song') await songCard(ctx, w, period)
  else if (kind === 'artist' && w.artistCard) await artistCard(ctx, w.artistCard, period)
  else if (kind === 'personality') personalityCard(ctx, w.personality, w, period)
  else receiptCard(ctx, w, period, name)
  brand(ctx, icon, ink, STORY_H - 150)
}
