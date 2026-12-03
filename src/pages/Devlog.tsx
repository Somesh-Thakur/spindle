// The dev log: every Spindle update, newest first, with what went wrong along the
// way and how it was fixed (lib/devlog.json). Opening it clears the bell's dot.
import { motion } from 'framer-motion'
import { Bug, ExternalLink, Sparkles, Wrench, Hammer } from 'lucide-react'
import { useEffect, useState, type CSSProperties } from 'react'
import { KineticTitle } from '../components/Kinetic'
import { DEVLOG, fmtDate, TAGS, useDevlog, type DevlogTag } from '../lib/devlog'

const ICON: Record<DevlogTag, typeof Sparkles> = { feature: Sparkles, fix: Bug, behind: Hammer }
const DISCORD = import.meta.env.VITE_DISCORD_INVITE as string | undefined
const GITHUB = 'https://github.com/Somesh-Thakur/spindle/blob/main/DEVLOG.md'

export function DevlogPage() {
  const [filter, setFilter] = useState<DevlogTag | 'all'>('all')
  // Entries that were new when the page opened keep their "New" mark while it's open.
  const [fresh] = useState(() => useDevlog.getState().unread)
  const markRead = useDevlog((s) => s.markRead)
  useEffect(() => markRead(), [markRead])

  const shown = DEVLOG.filter((e) => filter === 'all' || e.tag === filter)

  return (
    <div className="page devlog-page">
      <div className="sec-head">
        <KineticTitle as="h1">Dev log</KineticTitle>
        <p className="sec-lede">Every update to Spindle, what went wrong along the way, and how it was fixed.</p>
      </div>

      <div className="chips devlog-filters" role="radiogroup" aria-label="Show">
        {(['all', 'feature', 'fix', 'behind'] as const).map((t) => (
          <button key={t} role="radio" aria-checked={filter === t} className={`chip ${filter === t ? 'is-on' : ''}`} onClick={() => setFilter(t)}>
            {t === 'all' ? 'Everything' : TAGS[t]}
          </button>
        ))}
      </div>

      <ol className="devlog-list">
        {shown.map((e, i) => {
          const Icon = ICON[e.tag]
          const isNew = DEVLOG.indexOf(e) < fresh
          return (
            <motion.li
              key={e.id}
              className={`devlog-entry is-${e.tag}`}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '0px 0px -40px 0px' }}
              transition={{ duration: 0.45, delay: Math.min(i, 3) * 0.05, ease: [0.2, 0.8, 0.2, 1] }}
              style={{ ['--i' as string]: i } as CSSProperties}
            >
              <span className="devlog-node" aria-hidden="true">
                <Icon size={15} />
              </span>
              <article className="devlog-card glass">
                <header>
                  <span className="devlog-tag">{TAGS[e.tag]}</span>
                  <time dateTime={e.date}>{fmtDate(e.date)}</time>
                  {isNew && <span className="devlog-new">New</span>}
                </header>
                <h2>{e.title}</h2>
                <p className="devlog-summary">{e.summary}</p>
                {(e.problem || e.fix) && (
                  <div className="devlog-story">
                    {e.problem && (
                      <div className="devlog-problem">
                        <b>
                          <Bug size={14} /> What went wrong
                        </b>
                        <p>{e.problem}</p>
                      </div>
                    )}
                    {e.fix && (
                      <div className="devlog-fix">
                        <b>
                          <Wrench size={14} /> How it was fixed
                        </b>
                        <p>{e.fix}</p>
                      </div>
                    )}
                  </div>
                )}
              </article>
            </motion.li>
          )
        })}
      </ol>

      <div className="devlog-elsewhere">
        <span>Also on</span>
        <a href={GITHUB} target="_blank" rel="noreferrer">
          GitHub <ExternalLink size={13} />
        </a>
        {DISCORD && (
          <a href={DISCORD} target="_blank" rel="noreferrer">
            Discord <ExternalLink size={13} />
          </a>
        )}
      </div>
    </div>
  )
}
