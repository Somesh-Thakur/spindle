import { isSpeakerApp } from './lib/speaker'
import { SpeakerLock } from './components/SpeakerLock'
import { TesterWelcome } from './components/TesterWelcome'
import { useConnect } from './lib/connectState'
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion'
import { Suspense, useEffect, useRef, useState } from 'react'
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { Ambient } from './components/Ambient'
import { InstallPrompt, OfflinePill } from './components/AppChrome'
import { AuraField } from './components/AuraField'
import { Cursor } from './components/Cursor'
import { ErrorBoundary } from './components/ErrorBoundary'
import { AudioEngine } from './components/AudioEngine'
import { FullPlayer } from './components/FullPlayer'
import { Intro } from './components/Intro'
import { MiniPlayer } from './components/MiniPlayer'
import { Sidebar, TabBar } from './components/Nav'
import { Toasts } from './components/Toast'
import { VideoDock } from './components/VideoDock'
import { WhatsNew } from './components/WhatsNew'
import { CheckIn } from './components/CheckIn'
import { StageOverlay } from './components/StageOverlay'
import { Welcome } from './components/Welcome'
import { Home } from './pages/Home'
import {
  AboutPage,
  AdminPage,
  AlbumPage,
  ArtistPage,
  MixPage,
  AuthGate,
  BrowsePage,
  ChartsPage,
  DownloadsPage,
  EraPage,
  FeedbackPage,
  FullTracksPage,
  GenrePage,
  ImportPage,
  MakePlaylistPage,
  DevlogPage,
  LibraryPage,
  LikedPage,
  LyricsEditor,
  NotFound,
  PlaylistPage,
  prefetchAll,
  PublicShare,
  RecentPage,
  Search,
  SettingsPage,
  SharedPage,
  FriendsPage,
  FriendInvitePage,
  CollabPage,
  ShareSheet,
  JamSheet,
  JamInvitePage,
  StatsPage,
  WrappedPage,
  LinkDevicePage,
} from './lazy'
import { ScrollRoot } from './lib/scroll'
import { codeFromPath, rememberShare, takeRememberedShare } from './lib/share'
import { takePendingInvite } from './lib/friends'
import { takePendingJam } from './lib/jam'
import { JamPill } from './components/JamPill'
import { useAccount } from './lib/sync'
import { useCurrent, usePlayer } from './store/player'

/** True when this browser has a saved sign-in, before Supabase has confirmed it. */
const hadSession = (() => {
  try {
    return !!localStorage.getItem('aura:auth')
  } catch {
    return false
  }
})()

export default function App() {
  const status = useAccount((s) => s.status)
  const customCursor = usePlayer((s) => s.customCursor)
  // Opened from a share link (/s/<code>): people without an account get a public preview first.
  const [linkCode] = useState(codeFromPath)
  const [wantsIn, setWantsIn] = useState(false)
  // Spindle is members-only once accounts are switched on; 'off' is local development without Supabase.
  if (status === 'loading' || status === 'out') {
    const showLink = linkCode && !wantsIn && !(status === 'loading' && hadSession)
    return (
      <Suspense fallback={<div className="gate-loading" />}>
        {showLink ? (
          <PublicShare
            code={linkCode}
            onSignIn={() => {
              rememberShare(linkCode)
              setWantsIn(true)
            }}
          />
        ) : (
          <AuthGate />
        )}
        {customCursor && <Cursor />}
      </Suspense>
    )
  }
  return <Shell />
}

/** The window and taskbar read the song while one plays, otherwise just "Spindle" (not the long search title). */
function WindowTitle() {
  const track = useCurrent()
  const playing = usePlayer((s) => s.isPlaying)
  useEffect(() => {
    document.title = playing && track ? `${track.title} · ${track.artist.split(/,|&/)[0].trim()}` : 'Spindle'
  }, [track, playing])
  return null
}

function Shell() {
  const location = useLocation()
  const mainRef = useRef<HTMLElement>(null)
  const remote = useConnect((c) => !!c.target)
  const fullOpen = usePlayer((s) => s.fullOpen)
  const hasTrack = !!useCurrent()
  const hasVideo = usePlayer((s) => s.mode === 'yt' && s.videoStarted && !s.videoHidden)
  const prefs = usePlayer(useShallow((s) => ({ customCursor: s.customCursor, intro: s.intro, liveBackground: s.liveBackground })))
  // The tablet speaker keeps it light: no moving background, cursor or opening animation.
  const { customCursor, intro, liveBackground } = isSpeakerApp ? { customCursor: false, intro: false, liveBackground: false } : prefs

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
  }, [location.pathname])

  // Arrived from a share link, or signed in from one: open what was shared.
  const nav = useNavigate()
  useEffect(() => {
    // An invite to be friends, opened before signing in.
    const invite = takePendingInvite()
    if (invite && !location.hash.startsWith('#/friend/')) return nav(`/friend/${invite}`, { replace: true })
    // A Jam link, opened before signing in.
    const jam = takePendingJam()
    if (jam && !location.hash.startsWith('#/jam/')) return nav(`/jam/${jam}`, { replace: true })
    const code = takeRememberedShare() ?? codeFromPath()
    if (!code) return
    history.replaceState(null, '', '/' + location.hash)
    nav(`/shared/${code}`, { replace: true })
    // Runs once, when the app first opens.
  }, [])

  // Once the first screen is up, fetch the other pages in the background.
  useEffect(prefetchAll, [])

  return (
    <LayoutGroup>
    <div className={`app ${hasTrack ? 'has-player' : ''} ${hasVideo ? 'has-video' : ''} ${liveBackground ? '' : 'no-live-bg'} ${remote ? 'is-remote' : ''} ${fullOpen ? 'full-open' : ''}`}>
      <Ambient />
      {liveBackground && <AuraField />}
      {/* The remote for another device plays nothing itself (lib/connect.ts). */}
      {!remote && <AudioEngine />}
      <WindowTitle />
      <a className="skip-link" href="#main" onClick={(e) => (e.preventDefault(), mainRef.current?.focus())}>
        Skip to content
      </a>
      <Sidebar />
      <ScrollRoot.Provider value={mainRef}>
      <main className="main" id="main" tabIndex={-1} ref={mainRef}>
        {/* popLayout mounts the next page at once, so shared elements (the search box) can glide between pages. */}
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
          >
            {/* A crash in one page stays in that page: the player and navigation keep working. */}
            <ErrorBoundary inline resetKey={location.pathname}>
            <Suspense fallback={<div className="page page-loading" aria-busy="true" />}>
            <Routes location={location}>
              <Route path="/" element={<Home />} />
              <Route path="/search" element={<Search />} />
              <Route path="/browse" element={<BrowsePage />} />
              <Route path="/charts" element={<ChartsPage />} />
              <Route path="/full" element={<FullTracksPage />} />
              <Route path="/library" element={<LibraryPage />} />
              <Route path="/import" element={<ImportPage />} />
              <Route path="/make" element={<MakePlaylistPage />} />
              <Route path="/devlog" element={<DevlogPage />} />
              <Route path="/shared/:code" element={<SharedPage />} />
              <Route path="/friends" element={<FriendsPage />} />
              <Route path="/friend/:code" element={<FriendInvitePage />} />
              <Route path="/jam/:code" element={<JamInvitePage />} />
              <Route path="/collab/:id" element={<CollabPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/account" element={<SettingsPage />} />
              <Route path="/liked" element={<LikedPage />} />
              <Route path="/downloads" element={<DownloadsPage />} />
              <Route path="/stats" element={<StatsPage />} />
              <Route path="/wrapped" element={<WrappedPage />} />
              <Route path="/link" element={<LinkDevicePage />} />
              <Route path="/link/:id" element={<LinkDevicePage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/feedback" element={<FeedbackPage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="/playlist/:id" element={<PlaylistPage />} />
              <Route path="/recent" element={<RecentPage />} />
              <Route path="/album/:id" element={<AlbumPage />} />
              <Route path="/artist/:id" element={<ArtistPage />} />
              <Route path="/mix/:id" element={<MixPage />} />
              <Route path="/genre/:id" element={<GenrePage />} />
              <Route path="/era/:key" element={<EraPage />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
            </Suspense>
            </ErrorBoundary>
          </motion.div>
        </AnimatePresence>
      </main>
      </ScrollRoot.Provider>
      <MiniPlayer />
      <TabBar />
      <FullPlayer />
      <VideoDock />
      <Suspense fallback={null}>
        <LyricsEditor />
        <ShareSheet />
        <JamSheet />
      </Suspense>
      <InstallPrompt />
      <OfflinePill />
      <JamPill />
      <Toasts />
      <WhatsNew />
      <CheckIn />
      <StageOverlay />
      <Welcome />
      {customCursor && <Cursor />}
      {intro && <Intro />}
      {isSpeakerApp && <SpeakerLock />}
      {!isSpeakerApp && <TesterWelcome />}
    </div>
    </LayoutGroup>
  )
}
