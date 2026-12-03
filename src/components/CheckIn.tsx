// A short check-in that asks testers how Spindle is going, about once a week, since
// almost nobody opens the feedback page by themselves. Signed-in accounts only (not
// admins, not the Speaker tablet); it waits a few minutes into a visit and never
// covers another dialog. Answers land in the feedback inbox (#/admin) as "other".
import { AnimatePresence, motion } from 'framer-motion'
import { Frown, Heart, Laugh, Meh, Smile, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { checkAdmin, sendFeedback } from '../lib/feedback'
import { isSpeakerApp } from '../lib/speaker'
import { useAccount } from '../lib/sync'
import { toast } from './Toast'

const KEY = 'spindle:checkin-next'
const DAY = 86_400_000
/** How long into a visit before asking, so it never greets someone at the door. */
const SETTLE_MS = 3 * 60_000

const FACES = [
  { score: 1, label: 'Bad', Icon: Frown },
  { score: 2, label: 'Meh', Icon: Meh },
  { score: 3, label: 'Okay', Icon: Smile },
  { score: 4, label: 'Good', Icon: Laugh },
  { score: 5, label: 'Love it', Icon: Heart },
]

const readNext = () => {
  try {
    const v = Number(localStorage.getItem(KEY))
    return Number.isFinite(v) && v > 0 ? v : null
  } catch {
    return null
  }
}
const askAgainIn = (days: number) => {
  try {
    // A few hours either way, so it doesn't land at the same moment every week.
    localStorage.setItem(KEY, String(Date.now() + days * DAY + (Math.random() - 0.5) * DAY))
  } catch {
    /* private mode: it may ask again next visit */
  }
}

export function CheckIn() {
  const status = useAccount((s) => s.status)
  const [open, setOpen] = useState(false)
  const [score, setScore] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)

  useEffect(() => {
    if (status !== 'in' || isSpeakerApp) return
    const next = readNext()
    // Someone new gets a few days with Spindle before the first question.
    if (next === null) return askAgainIn(3)
    if (Date.now() < next) return
    let alive = true
    const id = setTimeout(async () => {
      if (!alive || (await checkAdmin())) return
      // Wait until nothing else is on screen (What's new, share sheets, Wrapped, karaoke).
      const tryOpen = () => {
        if (!alive) return
        if (document.querySelector('.wn-scrim, .share-sheet, .wrapped, .karaoke, [role="dialog"]')) return void setTimeout(tryOpen, 30_000)
        setOpen(true)
      }
      tryOpen()
    }, SETTLE_MS)
    return () => {
      alive = false
      clearTimeout(id)
    }
  }, [status])

  // In development: window.checkIn() opens it, to see it without waiting a week.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { checkIn?: () => void }
    w.checkIn = () => setOpen(true)
    return () => void delete w.checkIn
  }, [])

  const later = () => {
    askAgainIn(3)
    setOpen(false)
  }

  const send = async () => {
    if (!score) return
    setSending(true)
    try {
      const face = FACES.find((f) => f.score === score)!
      await sendFeedback('other', `Weekly check-in: ${score}/5 (${face.label})${note.trim() ? `\n\n${note.trim()}` : ''}`, location.hash || '#/')
      askAgainIn(7)
      setOpen(false)
      toast('Thanks! That really helps')
    } catch {
      toast('Couldn’t send that. Check your connection and try again.')
    } finally {
      setSending(false)
    }
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="wn-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={later}>
          <motion.div
            className="wn-card ci-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ci-title"
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
          >
            <button className="wn-close" onClick={later} aria-label="Not now">
              <X size={18} />
            </button>
            <span className="wn-kicker">Weekly check-in · 20 seconds</span>
            <h2 id="ci-title">How’s Spindle been this week?</h2>
            <div className="ci-faces" role="radiogroup" aria-label="Your rating">
              {FACES.map(({ score: s, label, Icon }) => (
                <button key={s} type="button" role="radio" aria-checked={score === s} className={`ci-face ${score === s ? 'is-on' : ''}`} onClick={() => setScore(s)}>
                  <Icon size={24} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <AnimatePresence initial={false}>
              {score !== null && (
                <motion.div className="ci-more" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                  <textarea
                    className="ci-note"
                    rows={3}
                    maxLength={4000}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={score <= 2 ? 'What went wrong? Even one line helps.' : 'Anything broken, missing or great? (optional)'}
                    autoFocus
                  />
                </motion.div>
              )}
            </AnimatePresence>
            <div className="wn-actions">
              <button className="btn" onClick={later}>
                Not now
              </button>
              <button className="btn btn-primary wn-go" onClick={() => void send()} disabled={!score || sending}>
                {sending ? 'Sending…' : 'Send'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
