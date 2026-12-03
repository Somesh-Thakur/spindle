import { Bell } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useDevlog } from '../lib/devlog'

/** The bell that opens the dev log, with a dot while there's something unread. */
export function DevlogBell({ className = '' }: { className?: string }) {
  const unread = useDevlog((s) => s.unread)
  return (
    <Link
      to="/devlog"
      className={`devlog-bell ${unread ? 'has-new' : ''} ${className}`}
      aria-label={unread ? `Dev log, ${unread} new ${unread === 1 ? 'update' : 'updates'}` : 'Dev log'}
      data-tip="Dev log"
    >
      <Bell size={19} />
      {unread > 0 && <span className="devlog-dot">{unread > 9 ? '9+' : unread}</span>}
    </Link>
  )
}
