import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase, supabaseConfigured } from './supabase'
import { api, assetUrl } from './api'
import ChunkAssets from './ChunkAssets'
import ConfirmDialog from './ConfirmDialog'
import type { Chunk, Profile } from './types'
import {
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  FileText,
  FolderArchive,
  Lock,
  LogOut,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import avaadaLogo from './assets/avaada-logo.png'
import './studio.css'

const PAGE_SIZES = [5, 10, 15, 20, 50, 100]
const DEFAULT_PAGE_SIZE = 5
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024

type Tab = 'chunks' | 'documents' | 'admin'
type ChunkWithOriginal = Chunk & { original_text?: string }

const keyOf = (c: Chunk) => `${c.doc}::${c.key}`

const pageOf = (loc?: string | null) => {
  const m = String(loc || '').match(/page\s+(\d+)/i)
  return m ? m[1] : null
}

const tokensOf = (text: string) => Math.max(1, Math.ceil(text.length / 4))

const statusOf = (c: Chunk) =>
  c.decision === 'ACCEPTED'
    ? 'ACCEPTED'
    : c.review_status === 'HELD'
      ? 'HELD'
      : c.validation_status || 'UNKNOWN'

const needsReview = (c: Chunk) =>
  c.decision !== 'ACCEPTED' &&
  (
    c.validation_status === 'WARN' ||
    c.validation_status === 'REVIEW' ||
    c.review_status === 'HELD'
  )

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'An unexpected error occurred.'
}

function App() {
  const [sessionUser, setSessionUser] = useState<any>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(false)

  // Increments whenever the authenticated session needs its profile refreshed.
  const [authRevision, setAuthRevision] = useState(0)

  // Prevents an older profile request from overwriting a newer request.
  const profileRequestRef = useRef(0)

  const [chunks, setChunks] = useState<Chunk[]>([])
  const [tab, setTab] = useState<Tab>('chunks')
  const [selectedDoc, setSelectedDoc] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('ALL')
  const [kind, setKind] = useState('ALL')
  const [showAccepted, setShowAccepted] = useState(true)
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(1)
  const [docPage, setDocPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [uploading, setUploading] = useState(false)
  const [uploadMessage, setUploadMessage] = useState('')
  const [activeJob, setActiveJob] = useState<string | null>(null)
  const [deletingDoc, setDeletingDoc] = useState('')
  const [confirmDoc, setConfirmDoc] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [uploadName, setUploadName] = useState('')
  const watchingRef = useRef<string | null>(null)
  const [users, setUsers] = useState<Profile[]>([])
  const [usersLoading, setUsersLoading] = useState(false)
  const [userSearch, setUserSearch] = useState('')
  const [savingRole, setSavingRole] = useState('')

  // ------------------------------------------------------------------
  // Authentication
  // ------------------------------------------------------------------

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false)
      return
    }

    let mounted = true

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return

      const nextUser = session?.user ?? null

      setSessionUser(nextUser)

      if (!nextUser) {
        // Only clear the profile when the user actually signs out.
        profileRequestRef.current += 1
        setProfile(null)
        setProfileLoading(false)
        setChunks([])
        setUsers([])
        setTab('chunks')
        return
      }

      // Do not clear the existing profile during TOKEN_REFRESHED.
      // This prevents the UI from temporarily falling back to "member".
      if (
        event === 'SIGNED_IN' ||
        event === 'TOKEN_REFRESHED' ||
        event === 'USER_UPDATED' ||
        event === 'INITIAL_SESSION'
      ) {
        setAuthRevision((revision) => revision + 1)
      }
    })

    // Get the current session once on startup.
    supabase.auth
      .getSession()
      .then(({ data, error: sessionError }) => {
        if (!mounted) return

        if (sessionError) {
          setError(sessionError.message)
        }

        setSessionUser(data.session?.user ?? null)
        setAuthLoading(false)
      })
      .catch((err) => {
        if (!mounted) return
        setError(getErrorMessage(err))
        setAuthLoading(false)
      })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [])

  // ------------------------------------------------------------------
  // Profile loading
  // ------------------------------------------------------------------

  async function loadProfile() {
    const requestId = ++profileRequestRef.current

    try {
      setProfileLoading(true)

      const loadedProfile = await api.me()

      // Ignore a response if a newer profile request has started.
      if (requestId !== profileRequestRef.current) return

      setProfile(loadedProfile)
      setError('')
    } catch (err) {
      if (requestId !== profileRequestRef.current) return

      setError(getErrorMessage(err))

      // Do not replace a previously loaded profile with a fake member role.
      // Keep the last valid profile until the backend can be reached again.
    } finally {
      if (requestId === profileRequestRef.current) {
        setProfileLoading(false)
      }
    }
  }

  useEffect(() => {
    if (!sessionUser?.id) {
      profileRequestRef.current += 1
      setProfile(null)
      setProfileLoading(false)
      setChunks([])
      return
    }

    void loadProfile()

    // The revision makes the profile reload after Supabase auth events,
    // even when the authenticated user ID has not changed.
  }, [sessionUser?.id, authRevision])

  // ------------------------------------------------------------------
  // Refresh profile when the user returns to the browser tab
  // ------------------------------------------------------------------

  useEffect(() => {
    if (!sessionUser?.id) return

    const refreshProfile = () => {
      if (document.visibilityState === 'visible') {
        void loadProfile()
      }
    }

    window.addEventListener('focus', refreshProfile)
    document.addEventListener('visibilitychange', refreshProfile)

    return () => {
      window.removeEventListener('focus', refreshProfile)
      document.removeEventListener('visibilitychange', refreshProfile)
    }
  }, [sessionUser?.id])

  // ------------------------------------------------------------------
  // Chunk and document loading
  // ------------------------------------------------------------------

  async function load() {
    setLoading(true)
    setError('')

    try {
      const list = await api.items()

      setChunks(list)

      if (!selectedDoc && list.length) {
        setSelectedDoc(list[0].doc)
      }
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (profile?.id) {
      void load()
    }
  }, [profile?.id])

  async function loadUsers() {
    setUsersLoading(true)
    try {
      setUsers(await api.adminUsers())
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setUsersLoading(false)
    }
  }

  useEffect(() => {
    if (tab === 'admin' && profile?.role === 'admin') {
      void loadUsers()
    }
  }, [tab, profile?.role])

  // ------------------------------------------------------------------
  // Derived data
  // ------------------------------------------------------------------

  const docs = useMemo(
    () =>
      Array.from(new Set(chunks.map((c) => c.doc))).sort(
        (a, b) => a.localeCompare(b),
      ),
    [chunks],
  )

  const docChunks = useMemo(
    () => chunks.filter((c) => !selectedDoc || c.doc === selectedDoc),
    [chunks, selectedDoc],
  )

  const visible = useMemo(
    () =>
      chunks.filter(
        (c) =>
          (!selectedDoc || c.doc === selectedDoc) &&
          (showAccepted || c.decision !== 'ACCEPTED') &&
          (
            status === 'ALL' ||
            (
              status === 'ACCEPTED'
                ? c.decision === 'ACCEPTED'
                : c.validation_status === status ||
                  c.review_status === status
            )
          ) &&
          (kind === 'ALL' || c.kind === kind) &&
          (
            !query ||
            [
              c.doc,
              c.key,
              c.text,
              c.section,
              c.location,
              ...(c.reasons ?? []),
            ]
              .join(' ')
              .toLowerCase()
              .includes(query.toLowerCase())
          ),
      ),
    [chunks, selectedDoc, showAccepted, status, kind, query],
  )

  const kinds = useMemo(
    () =>
      Array.from(new Set(chunks.map((c) => c.kind).filter(Boolean))).sort(),
    [chunks],
  )

  // Chunk table paging
  const pages = Math.max(1, Math.ceil(visible.length / pageSize))
  const currentPage = Math.min(page, pages)
  const pageItems = visible.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  )

  // Document list paging
  const docPages = Math.max(1, Math.ceil(docs.length / pageSize))
  const docCurrent = Math.min(docPage, docPages)
  const docItems = docs.slice(
    (docCurrent - 1) * pageSize,
    docCurrent * pageSize,
  )

  // Reset pagination when the view changes.
  useEffect(() => {
    setPage(1)
  }, [selectedDoc, query, status, kind, showAccepted, pageSize])

  useEffect(() => {
    setDocPage(1)
  }, [pageSize])

  const reviewCount = chunks.filter(needsReview).length

  const counts = {
    PASS: 0,
    WARN: 0,
    REVIEW: 0,
    HELD: 0,
    ACCEPTED: 0,
  } as Record<string, number>

  docChunks.forEach((c) => {
    const s = statusOf(c)
    if (s in counts) counts[s]++
  })

  function resetFilters() {
    setQuery('')
    setSelectedDoc('')
    setStatus('ALL')
    setKind('ALL')
    setShowAccepted(true)
    setOpenKeys(new Set())
  }

  function toggleOpen(k: string) {
    setOpenKeys((previous) => {
      const next = new Set(previous)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }

  // ------------------------------------------------------------------
  // Actions
  // ------------------------------------------------------------------

  async function upload(file?: File) {
    if (!file) return

    if (file.size > MAX_UPLOAD_BYTES) {
      setError('File exceeds the 100 MB upload limit.')
      return
    }

    setUploading(true)
    setUploadName(file.name)
    setUploadMessage('Uploading and queueing extraction…')
    setError('')

    try {
      const result: any = await api.upload(file)
      const jobId = result.job_id || result.id

      setUploadMessage(
        result.message ||
          `Upload accepted${jobId ? ` · job ${jobId}` : ''}.`,
      )

      if (jobId) {
        rememberJob(jobId)
        await watchJob(jobId)
        return
      }

      await load()
      setNotice('Document extracted and added to your library.')
    } catch (err) {
      setError(getErrorMessage(err))
      setUploadMessage('')
    } finally {
      // watchJob resets this itself; this covers a failed upload.
      if (!watchingRef.current) setUploading(false)
    }
  }

  // The job id is kept so progress and Cancel come back after a page reload.
  const jobStorageKey = `pagewise-job-${profile?.id ?? ''}`

  function rememberJob(jobId: string | null) {
    try {
      if (jobId) localStorage.setItem(jobStorageKey, jobId)
      else localStorage.removeItem(jobStorageKey)
    } catch {
      // Storage can be unavailable; only resuming after a reload is lost.
    }
  }

  async function watchJob(jobId: string) {
    if (watchingRef.current) return
    watchingRef.current = jobId
    setActiveJob(jobId)
    setUploading(true)

    try {
      // Keep checking until the backend reports an end state; it enforces the time limit.
      let failures = 0

      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 3000))

        let job
        try {
          job = await api.job(jobId)
          failures = 0
        } catch (err) {
          // A server restart makes a few checks fail; the job is retried, so keep waiting.
          if (getErrorMessage(err) === 'Job not found') {
            rememberJob(null)
            throw err
          }
          if (++failures >= 100) throw err
          continue
        }

        const jobStatus = String(job.status).toLowerCase()

        setProgress(job.progress ?? null)
        setUploadMessage(
          `Extraction ${job.status}${job.stage ? ` · ${job.stage}` : ''}${
            job.progress != null ? ` · ${job.progress}%` : ''
          }`,
        )

        if (jobStatus === 'failed') {
          rememberJob(null)
          if (job.error === 'Cancelled by user') {
            setUploadMessage('')
            setNotice('Extraction cancelled.')
            return
          }
          throw new Error(job.error || 'Extraction failed')
        }

        if (['completed', 'complete', 'succeeded'].includes(jobStatus)) break
      }

      rememberJob(null)
      await load()
      setNotice('Document extracted and added to your library.')
    } catch (err) {
      setError(getErrorMessage(err))
      setUploadMessage('')
    } finally {
      watchingRef.current = null
      setActiveJob(null)
      setProgress(null)
      setCancelling(false)
      setUploading(false)
    }
  }

  async function deleteDocument(doc: string) {
    setDeletingDoc(doc)
    setError('')
    try {
      const result = await api.deleteDocument(doc)
      if (selectedDoc === doc) setSelectedDoc('')
      await load()
      if (result.warning) setError(result.warning)
      else setNotice(`Deleted ${doc} and its ${result.chunks} chunks.`)
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setDeletingDoc('')
      setConfirmDoc('')
    }
  }

  async function cancelUpload() {
    if (!activeJob || !window.confirm('Cancel this extraction?')) return
    setCancelling(true)
    try {
      await api.cancelJob(activeJob)
    } catch (err) {
      setError(getErrorMessage(err))
      setCancelling(false)
    }
  }

  useEffect(() => {
    if (!profile?.id) return
    let saved: string | null = null
    try {
      saved = localStorage.getItem(jobStorageKey)
    } catch {
      return
    }
    if (saved) void watchJob(saved)
  }, [profile?.id])

  async function exportChunks(mode: 'accepted' | 'file' | 'all') {
    const exportQuery =
      mode === 'accepted'
        ? '?reviewed=1'
        : mode === 'file'
          ? `?doc=${encodeURIComponent(selectedDoc)}`
          : ''

    const name =
      mode === 'accepted'
        ? 'pagewise_accepted_chunks.json'
        : mode === 'file'
          ? `${selectedDoc}_chunks.json`
          : 'pagewise_all_chunks.json'

    try {
      const blob = await api.exportUrl(exportQuery)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')

      a.href = url
      a.download = name
      a.click()

      URL.revokeObjectURL(url)
    } catch (err) {
      setError(getErrorMessage(err))
    }
  }

  async function acceptPassed() {
    const scope = selectedDoc || 'all your documents'

    if (!window.confirm(`Accept all PASS chunks in ${scope}?`)) return

    try {
      const result = await api.acceptPassed(selectedDoc || undefined)
      setNotice(result.message || 'Done.')
      await load()
    } catch (err) {
      setError(getErrorMessage(err))
    }
  }

  async function signIn() {
    if (!supabase) return

    const { error: signInError } =
      await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      })

    if (signInError) {
      setError(signInError.message)
    }
  }

  async function signOut() {
    if (!supabase) return

    const { error: signOutError } = await supabase.auth.signOut()

    if (signOutError) {
      setError(signOutError.message)
    }
  }

  async function changeRole(
    user: Profile,
    role: 'user' | 'admin',
  ) {
    setSavingRole(user.id)

    try {
      await api.setRole(user.id, role)
      await loadUsers()
      setNotice(`${user.email} is now ${role}.`)

      // If the current user's own role is changed, reload their profile.
      if (user.id === profile?.id) {
        await loadProfile()
      }
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setSavingRole('')
    }
  }

  // ------------------------------------------------------------------
  // Authentication gates
  // ------------------------------------------------------------------

  if (authLoading) {
    return <div className="ds-center">Loading Pagewise…</div>
  }

  if (!supabaseConfigured) {
    return <SetupScreen />
  }

  if (!sessionUser) {
    return <LoginPage onSignIn={signIn} />
  }

  const isAdmin = profile?.role === 'admin'

  const filteredUsers = users.filter((u) =>
    u.email.toLowerCase().includes(userSearch.toLowerCase()),
  )

  // ------------------------------------------------------------------
  // Main UI
  // ------------------------------------------------------------------

  return (
    <div className="ds-app">
      <AppHeader
        tab={tab}
        setTab={setTab}
        isAdmin={isAdmin}
        role={
          profileLoading && !profile
            ? 'Loading…'
            : profile?.role || 'Unavailable'
        }
        name={sessionUser.user_metadata?.full_name}
        email={sessionUser.email}
        onRefresh={load}
        onSignOut={signOut}
      />

      <main className="ds-wrap ds-main">
        {(error || notice) && (
          <div className={error ? 'ds-alert error' : 'ds-alert success'}>
            {error ? <CircleAlert size={16} /> : <Check size={16} />}
            <span>{error || notice}</span>
            <button
              className="ds-icon-btn sm"
              onClick={() => {
                setError('')
                setNotice('')
              }}
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* ALL CHUNKS */}
        {tab === 'chunks' && (
          <div className="ds-layout">
            <aside className="ds-side">
              <section className="ds-panel ds-filters">
                <div className="ds-filter-head">
                  <h2>Filter chunks</h2>
                  <button type="button" className="ds-linkbtn" onClick={resetFilters}>
                    Reset
                  </button>
                </div>

                <label className="ds-fld">
                  <span className="ds-lbl">Document</span>
                  <select
                    value={selectedDoc}
                    onChange={(e) => {
                      setSelectedDoc(e.target.value)
                      setOpenKeys(new Set())
                    }}
                  >
                    <option value="">All documents ({docs.length})</option>
                    {docs.map((doc) => (
                      <option key={doc} value={doc}>
                        {doc}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="ds-row2">
                  <label className="ds-fld">
                    <span className="ds-lbl">Status</span>
                    <select value={status} onChange={(e) => setStatus(e.target.value)}>
                      <option value="ALL">All statuses</option>
                      <option>PASS</option>
                      <option>WARN</option>
                      <option>REVIEW</option>
                      <option>HELD</option>
                      <option>ACCEPTED</option>
                    </select>
                  </label>

                  <label className="ds-fld">
                    <span className="ds-lbl">Type</span>
                    <select value={kind} onChange={(e) => setKind(e.target.value)}>
                      <option value="ALL">All types</option>
                      {kinds.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="ds-check">
                  <input
                    type="checkbox"
                    checked={showAccepted}
                    onChange={(e) => setShowAccepted(e.target.checked)}
                  />
                  Include accepted chunks
                </label>

                <div className="ds-batch">

                <button
                  type="button"
                  className="ds-btn primary wide"
                  onClick={acceptPassed}
                  disabled={counts.PASS === 0}
                >
                  <CheckCheck size={16} />
                  Accept all PASS ({counts.PASS})
                </button>

                <div className="ds-export-block">
                  <span className="ds-eyebrow-lbl">Export JSON</span>

                  <button
                    type="button"
                    className="ds-btn ds-export"
                    onClick={() => exportChunks('accepted')}
                  >
                    Export accepted
                    <Download size={14} />
                  </button>

                  <button
                    type="button"
                    className="ds-btn ds-export"
                    onClick={() => exportChunks('file')}
                    disabled={!selectedDoc}
                  >
                    File JSON
                    <FileJson size={14} />
                  </button>

                  <button
                    type="button"
                    className="ds-btn ds-export"
                    onClick={() => exportChunks('all')}
                  >
                    All files JSON
                    <FolderArchive size={14} />
                  </button>
                </div>
              </div>
              </section>
            </aside>

            <div className="ds-content">
              <div className="ds-toolbar">
                <div className={`ds-toolbar-left ${selectedDoc ? '' : 'stacked'}`}>
                  <p>
                    Showing <span className="ds-strong">{visible.length}</span> of{' '}
                    <span className="ds-strong">{docChunks.length}</span> chunks
                    {selectedDoc ? '' : ` across ${docs.length} document(s)`}
                  </p>

                  <span className="ds-vdiv" aria-hidden="true" />

                  <div className="ds-chips">
                    <span className="ds-chip pass">{counts.PASS} PASS</span>
                    <span className="ds-chip warn">{counts.WARN} WARN</span>
                    <span className="ds-chip review">{counts.REVIEW} REVIEW</span>
                    <span className="ds-chip held">{counts.HELD} HELD</span>
                    <span className="ds-chip accepted">{counts.ACCEPTED} ACCEPTED</span>
                  </div>
                </div>

                <div className="ds-toolbar-actions">
                  <button
                    type="button"
                    className="ds-btn sm"
                    onClick={() => setOpenKeys(new Set(pageItems.map(keyOf)))}
                  >
                    <ChevronsUpDown size={14} />
                    Expand
                  </button>

                  <button
                    type="button"
                    className="ds-btn sm"
                    onClick={() => setOpenKeys(new Set())}
                  >
                    <ChevronsDownUp size={14} />
                    Collapse
                  </button>
                </div>
              </div>

              <section className="ds-panel">
                <div className="ds-thead ds-grid-row">
                  <div className="ds-cfirst">
                    <span style={{ width: 16 }} />
                    Content
                  </div>
                  <div>Status</div>
                  <div className="ds-col-opt">Type</div>
                  <div className="ds-col-opt">Page / Chunk</div>
                  <div className="ds-col-opt r">Tokens</div>
                  <div className="ds-col-opt r">Elements</div>
                </div>

                {loading ? (
                  <div className="ds-empty">Loading chunks…</div>
                ) : pageItems.length === 0 ? (
                  <div className="ds-empty">
                    {chunks.length === 0
                      ? 'No chunks yet. Upload a document to start.'
                      : 'No chunks match the current filters.'}
                  </div>
                ) : (
                  pageItems.map((c) => (
                    <ChunkRow
                      key={keyOf(c)}
                      chunk={c}
                      open={openKeys.has(keyOf(c))}
                      isAdmin={isAdmin}
                      showDoc={!selectedDoc}
                      onToggle={() => toggleOpen(keyOf(c))}
                      onDone={load}
                      onNotice={setNotice}
                      onError={setError}
                    />
                  ))
                )}

                <Pager
                  total={visible.length}
                  page={currentPage}
                  pages={pages}
                  pageSize={pageSize}
                  onPage={setPage}
                  onPageSize={setPageSize}
                />
              </section>
            </div>
          </div>
        )}

        {/* DOCUMENTS / UPLOAD */}
        {tab === 'documents' && (
          <div className="ds-layout">
            <aside className="ds-side">
              <section className="ds-panel">
                <div className="ds-panel-head">
                  <h2>Upload a document</h2>
                  <span className="ds-chip pass">
                    {uploading ? 'Processing…' : 'Pipeline connected'}
                  </span>
                </div>

                <div className="ds-panel-body">
                  <div className="ds-dropzone">
                    <span className="ds-drop-icon" aria-hidden="true">
                      <UploadCloud size={20} />
                    </span>
                    <b className="ds-drop-title">Drop a file or browse</b>
                    <span className="ds-drop-hint">
                      PDF, DOCX, XLSX, PPTX, CSV, XML, TXT or image (max 100 MB)
                    </span>

                    <label className={`ds-btn primary ${uploading ? 'disabled' : ''}`}>
                      <UploadCloud size={16} />
                      {uploading ? 'Processing…' : 'Upload & extract'}

                      <input
                        type="file"
                        hidden
                        disabled={uploading}
                        accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.docx,.xlsx,.pptx,.csv,.xml,.txt"
                        onChange={(e) => {
                          void upload(e.target.files?.[0])
                          e.currentTarget.value = ''
                        }}
                      />
                    </label>
                  </div>

                  {(uploading || activeJob) && (
                    <div className="ds-progress">
                      <div className="ds-progress-top">
                        <span className="truncate">{uploadName || 'Extraction'}</span>
                        <span className="ds-mono">
                          {progress != null ? `${progress}%` : ''}
                        </span>
                      </div>

                      <div
                        className="ds-bar"
                        role="progressbar"
                        aria-label="Extraction progress"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={progress ?? undefined}
                      >
                        <i style={{ width: `${progress ?? 0}%` }} />
                      </div>

                      <div className="ds-progress-foot">
                        <span className="truncate">
                          {uploadMessage || 'Queueing extraction…'}
                        </span>

                        {activeJob && (
                          <button
                            type="button"
                            className="ds-btn sm"
                            onClick={() => void cancelUpload()}
                            disabled={cancelling}
                          >
                            {cancelling ? 'Cancelling…' : 'Cancel'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </aside>

            <div className="ds-content">
              <section className="ds-panel">
                <div className="ds-panel-head">
                  <div>
                    <h3>Documents</h3>
                    <p>Click a document to inspect and review its extracted chunks.</p>
                  </div>
                  <span className="ds-mono ds-muted">
                    {docs.length} doc(s) · {chunks.length} chunks · {reviewCount} need review
                  </span>
                </div>

                {loading ? (
                  <div className="ds-empty">Loading documents…</div>
                ) : docs.length === 0 ? (
                  <div className="ds-empty">
                    <FileText size={28} />
                    <b>No documents yet</b>
                    <span>Upload a file to start an extraction.</span>
                  </div>
                ) : (
                  docItems.map((doc) => {
                    const rows = chunks.filter((c) => c.doc === doc)
                    const pending = rows.filter(needsReview).length
                    const accepted = rows.filter(
                      (c) => c.decision === 'ACCEPTED',
                    ).length

                    return (
                      <div key={doc} className="ds-docline">
                        <button
                          className="ds-docrow"
                          onClick={() => {
                            setSelectedDoc(doc)
                            setOpenKeys(new Set())
                            setTab('chunks')
                          }}
                        >
                          <div className="ds-doc-icon">
                            <FileText size={18} />
                          </div>

                          <div className="ds-doc-info">
                            <b className="truncate">{doc}</b>
                            <span>
                              {rows.length} chunks ·{' '}
                              {rows[0]?.source_type?.toUpperCase() || 'DOCUMENT'}
                            </span>
                          </div>

                          <div className="ds-doc-metrics">
                            <span className="ds-tag warn">{pending} need review</span>
                            <span className="ds-tag pass">{accepted} accepted</span>
                          </div>

                          <ChevronRight size={16} className="ds-muted" />
                        </button>

                        <button
                          type="button"
                          className="ds-btn sm danger square"
                          onClick={() => setConfirmDoc(doc)}
                          disabled={deletingDoc !== ''}
                          aria-label={`Delete ${doc}`}
                          title="Delete file and all its chunks"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )
                  })
                )}

                {docs.length > 0 && (
                  <Pager
                    total={docs.length}
                    page={docCurrent}
                    pages={docPages}
                    pageSize={pageSize}
                    onPage={setDocPage}
                    onPageSize={setPageSize}
                  />
                )}
              </section>
            </div>
          </div>
        )}

        <ConfirmDialog
          open={confirmDoc !== ''}
          title="Delete this file?"
          subject={confirmDoc}
          message={`Its ${chunks.filter((c) => c.doc === confirmDoc).length} chunks, figures, original file and review history will be removed permanently.`}
          confirmLabel="Delete file"
          busy={deletingDoc !== ''}
          onConfirm={() => void deleteDocument(confirmDoc)}
          onCancel={() => setConfirmDoc('')}
        />

        {/* ADMIN / USER ACCESS */}
        {tab === 'admin' && isAdmin && (
          <div className="ds-layout">
            <aside className="ds-side">
              <section className="ds-panel">
                <div className="ds-panel-head">
                  <div>
                    <h3>Manage user access</h3>
                    <p>Grant or revoke administrator access.</p>
                  </div>
                  <span className="ds-icon-tile" aria-hidden="true">
                    <ShieldCheck size={18} />
                  </span>
                </div>

                <div className="ds-panel-body">
                  <div className="ds-admin-note">
                    Admin access is assigned by the backend, not by the
                    browser. Keep at least one trusted administrator.
                  </div>

                  <label className="ds-fld">
                    <span className="ds-lbl">Search users</span>
                    <div className="ds-inputwrap">
                      <Search size={16} />
                      <input
                        type="search"
                        placeholder="Search by email…"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                      />
                    </div>
                  </label>
                </div>
              </section>
            </aside>

            <div className="ds-content">
              <section className="ds-panel">
                <div className="ds-panel-head">
                  <h3>Workspace members</h3>
                  <span className="ds-mono ds-muted">
                    {users.length} users · {users.filter((u) => u.role === 'admin').length} admins
                  </span>
                </div>

                <div className="ds-table">
                  <div className="ds-table-head">
                    <span>User</span>
                    <span>Role</span>
                    <span>Access</span>
                  </div>

                  {filteredUsers.map((u) => (
                    <div className="ds-table-row" key={u.id}>
                      <div>
                        <b>{u.email}</b>
                        <small>{u.id}</small>
                      </div>

                      <span
                        className={
                          u.role === 'admin'
                            ? 'ds-role-admin'
                            : 'ds-role-member'
                        }
                      >
                        {u.role === 'admin' ? 'Admin' : 'User'}
                      </span>

                      <div>
                        <button
                          className={`ds-btn sm ${u.role === 'admin' ? '' : 'primary'}`}
                          disabled={savingRole === u.id || u.id === profile?.id}
                          onClick={() =>
                            changeRole(
                              u,
                              u.role === 'admin' ? 'user' : 'admin',
                            )
                          }
                        >
                          {savingRole === u.id
                            ? 'Saving…'
                            : u.role === 'admin'
                              ? 'Remove admin'
                              : 'Make admin'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {usersLoading ? (
                  <div className="ds-empty">Loading users…</div>
                ) : users.length === 0 ? (
                  <div className="ds-empty">No users found.</div>
                ) : null}
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

/* ------------------------------------------------------------------
   Chunk row: collapsible, edit + accept inside
------------------------------------------------------------------ */

function ChunkRow({
  chunk,
  open,
  isAdmin,
  showDoc,
  onToggle,
  onDone,
  onNotice,
  onError,
}: {
  chunk: ChunkWithOriginal
  open: boolean
  isAdmin: boolean
  showDoc: boolean
  onToggle: () => void
  onDone: () => void
  onNotice: (m: string) => void
  onError: (m: string) => void
}) {
  const [text, setText] = useState(chunk.text)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')

  useEffect(() => {
    setText(chunk.text)
  }, [chunk.text])

  const st = statusOf(chunk)
  const locked = !isAdmin && chunk.decision === 'ACCEPTED'
  const page = pageOf(chunk.location)
  const [confirming, setConfirming] = useState(false)
  const elements = chunk.element_ids?.length ?? 0
  const preview = chunk.text.replace(/\s+/g, ' ').trim().slice(0, 160)

  async function save() {
    if (!text.trim()) {
      return onError('The edited text is empty.')
    }

    setBusy('save')

    try {
      await api.edit(chunk.doc, chunk.key, text.trim(), note)
      onNotice('Edit saved. Review and accept it when ready.')
      onDone()
    } catch (err) {
      onError(getErrorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function accept() {
    setBusy('accept')

    try {
      await api.accept(chunk.doc, chunk.key, note)
      onNotice('Chunk accepted.')
      onDone()
    } catch (err) {
      onError(getErrorMessage(err))
    } finally {
      setBusy('')
    }
  }

  async function remove() {
    setConfirming(false)
    setBusy('delete')

    try {
      await api.deleteChunk(chunk.doc, chunk.key, note)
      onNotice('Chunk deleted.')
      onDone()
    } catch (err) {
      onError(getErrorMessage(err))
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="ds-chunk">
      <button
        className={`ds-row ds-grid-row ${open ? 'open' : ''}`}
        aria-expanded={open}
        onClick={onToggle}
      >
        <div className="ds-cfirst">
          <ChevronRight
            size={16}
            className={`ds-chev ${open ? 'open' : ''}`}
          />
          <span className="ds-ctext-wrap">
            <span className="ds-ctext">{preview || '(empty chunk)'}</span>
            {showDoc && <span className="ds-cdoc">{chunk.doc}</span>}
          </span>
        </div>

        <div>
          <span className={`ds-status ds-st-${st.toLowerCase()}`}>{st}</span>
        </div>

        <div className="ds-col-opt">
          <span className="ds-badge">{chunk.kind || 'chunk'}</span>
        </div>

        <div className="ds-num ds-numl ds-col-opt">
          {page ? `Page ${page}` : '—'}
          {chunk.chunk_number ? `, Chunk ${chunk.chunk_number}` : ''}
        </div>
        <div className="ds-num ds-col-opt">{tokensOf(chunk.text)}</div>
        <div className="ds-num ds-col-opt">{elements}</div>
      </button>

      <ConfirmDialog
        open={confirming}
        title="Delete this chunk?"
        message="It is removed from the library. The uploaded file is not changed."
        confirmLabel="Delete chunk"
        onConfirm={() => void remove()}
        onCancel={() => setConfirming(false)}
      />

      {open && (
        <div className="ds-detail">
          <div className="ds-dgrid">
            <div>
              <div className="ds-dhead">
                <span className="ds-lbl">Extracted chunk content</span>
                <button
                  className="ds-btn sm"
                  onClick={() => navigator.clipboard.writeText(chunk.text)}
                >
                  <Copy size={14} /> Copy text
                </button>
              </div>

              <textarea
                className="ds-textarea"
                aria-label="Extracted chunk content"
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={7}
                disabled={locked}
              />

              {(chunk.reasons?.length ?? 0) > 0 && (
                <div className="ds-warn" role="status">
                  <CircleAlert size={16} />
                  <ul>
                    {(chunk.reasons ?? []).map((reason, i) => (
                      <li key={i}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              <ChunkAssets chunk={chunk} />

              <label className="ds-fld">
                <span className="ds-lbl">Review note (optional)</span>
                <input
                  className="ds-input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Add a reason or review note…"
                />
              </label>

              <div className="ds-actions">
                <button
                  className="ds-btn sm primary"
                  disabled={locked || busy !== ''}
                  onClick={save}
                >
                  <Pencil size={14} /> Save edit
                </button>

                <button
                  className="ds-btn sm"
                  disabled={chunk.decision === 'ACCEPTED' || busy !== ''}
                  onClick={accept}
                >
                  <Check size={14} className="ds-ok-ico" /> Accept chunk
                </button>

                <button
                  className="ds-btn sm danger ds-push"
                  disabled={locked || busy !== ''}
                  onClick={() => setConfirming(true)}
                >
                  <Trash2 size={14} /> Delete chunk
                </button>
              </div>

              {(chunk.original_text || (chunk.history?.length ?? 0) > 0) && (
                <div className="ds-orig-grid">
                  {chunk.original_text && (
                    <details className="ds-orig">
                      <summary>Original extracted text</summary>
                      <pre>{chunk.original_text}</pre>
                    </details>
                  )}

                  {(chunk.history?.length ?? 0) > 0 && (
                    <details className="ds-orig">
                      <summary>Review history ({chunk.history?.length ?? 0})</summary>
                      {(chunk.history ?? []).map((h, i) => (
                        <pre key={i}>{JSON.stringify(h, null, 2)}</pre>
                      ))}
                    </details>
                  )}
                </div>
              )}
            </div>

            <aside className="ds-meta">
              {chunk.evidence && (
                <div className="ds-evidence-block">
                  <span className="ds-lbl">Evidence / diagram</span>
                  <a href={assetUrl(chunk.evidence)} target="_blank" rel="noreferrer">
                    <img
                      className="ds-evidence"
                      src={assetUrl(chunk.evidence)}
                      alt="Chunk evidence"
                    />
                  </a>
                </div>
              )}

              <div>
                <span className="ds-lbl">Chunk metadata</span>

                <dl>
                  <dt>Location</dt>
                  <dd>
                    {chunk.location || '—'}
                    {chunk.chunk_number ? `, Chunk ${chunk.chunk_number}` : ''}
                  </dd>

                  <dt>Section</dt>
                  <dd>{chunk.section || '—'}</dd>

                  <dt>Elements</dt>
                  <dd>{elements}</dd>

                  <dt>Char length</dt>
                  <dd>{chunk.text.length.toLocaleString()} chars</dd>

                  <dt>Decision</dt>
                  <dd>{chunk.decision || 'Pending'}</dd>

                  <dt>Chunk ID</dt>
                  <dd>{chunk.key}</dd>
                </dl>
              </div>

              {chunk.has_original && (
                <button
                  className="ds-btn sm ds-full"
                  onClick={() =>
                    api.source(chunk.doc).then((blob) => {
                      const url = URL.createObjectURL(blob)
                      window.open(url, '_blank', 'noopener,noreferrer')
                    })
                  }
                >
                  <ExternalLink size={14} /> Open original document
                </button>
              )}
            </aside>
          </div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------
   Pager
------------------------------------------------------------------ */

function Pager({
  total,
  page,
  pages,
  pageSize,
  onPage,
  onPageSize,
}: {
  total: number
  page: number
  pages: number
  pageSize: number
  onPage: (p: number) => void
  onPageSize: (n: number) => void
}) {
  const from = total ? (page - 1) * pageSize + 1 : 0
  const to = Math.min(total, page * pageSize)

  return (
    <div className="ds-pager">
      <span>
        Showing {from}–{to} of {total}
      </span>

      <div className="ds-pctl">
        <label className="ds-psize">
          Rows per page
          <select
            value={pageSize}
            onChange={(e) =>
              onPageSize(Number(e.target.value))
            }
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>

        <button
          className="ds-btn sm"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft size={14} /> Previous
        </button>

        <span className="ds-mono">
          Page {page} of {pages}
        </span>

        <button
          className="ds-btn sm"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next <ChevronRight size={14} />
        </button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------
   Header
------------------------------------------------------------------ */

function AppHeader({
  tab,
  setTab,
  isAdmin,
  role,
  name,
  email,
  onRefresh,
  onSignOut,
}: {
  tab: Tab
  setTab: (t: Tab) => void
  isAdmin: boolean
  role: string
  name?: string
  email?: string
  onRefresh: () => void
  onSignOut: () => void
}) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return

    const onDown = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node)
      ) {
        setOpen(false)
      }
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }

    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)

    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const tabs: { id: Tab; label: string }[] = [
    {
      id: 'chunks',
      label: isAdmin ? 'All chunks' : 'Your chunks',
    },
    {
      id: 'documents',
      label: 'Upload',
    },
    ...(isAdmin
      ? [{ id: 'admin' as Tab, label: 'User access' }]
      : []),
  ]

  const displayName = name || email || 'Signed in'
  const initial = displayName.charAt(0).toUpperCase()
  const RoleIcon = isAdmin ? ShieldCheck : Shield

  const roleLabel =
    role === 'admin'
      ? 'Admin'
      : role === 'user'
        ? 'User'
        : role

  return (
    <header className="ds-header">
      <div className="ds-topline" />

      <div className="ds-wrap ds-headrow">
        <div className="ds-brand">
          <img
            className="ds-logo"
            src={avaadaLogo}
            alt="Avaada Group"
          />

          <div className="ds-sep">
            <h1>Avaada Extraction Pipeline</h1>
          </div>
        </div>

        <nav
          className="ds-segment"
          role="tablist"
          aria-label="Studio views"
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? 'active' : ''}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="ds-menu" ref={menuRef}>
          <button
            className="ds-user"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <span className="ds-avatar" aria-hidden="true">
              {initial}
            </span>

            <span className="ds-user-meta">
              <b>{displayName}</b>
              <span className="ds-role-tag">
                <RoleIcon size={12} />
                {roleLabel}
              </span>
            </span>

            <ChevronDown
              size={14}
              className={`ds-caret ${open ? 'open' : ''}`}
            />
          </button>

          {open && (
            <div className="ds-dropdown" role="menu">
              <div className="ds-dd-head">
                <b>{displayName}</b>

                {email && email !== displayName && (
                  <span>{email}</span>
                )}

                <span className="ds-role-tag">
                  <RoleIcon size={12} />
                  {roleLabel}
                </span>
              </div>

              <button
                role="menuitem"
                className="ds-dd-item"
                onClick={() => {
                  setOpen(false)
                  onRefresh()
                }}
              >
                <RefreshCw size={15} /> Refresh
              </button>

              <button
                role="menuitem"
                className="ds-dd-item danger"
                onClick={() => {
                  setOpen(false)
                  onSignOut()
                }}
              >
                <LogOut size={15} /> Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

/* ------------------------------------------------------------------
   Login screen
------------------------------------------------------------------ */

function LoginPage({
  onSignIn,
}: {
  onSignIn: () => void
}) {
  return (
    <div className="ds-split">
      <section className="ds-login-hero">
        <div className="ds-logo-box">
          <img className="ds-logo" src={avaadaLogo} alt="Avaada Group" />
        </div>

        <div className="ds-login-copy">
          <span className="ds-eyebrow">Avaada Extraction Pipeline</span>

          <h2>Extract, validate, and ship structured document data.</h2>

          <p>
            Review extracted content, validate relationships against
            technical diagrams, and manage document quality in one workspace.
          </p>

          <ul className="ds-features">
            <li>
              <span className="ds-check-ico" aria-hidden="true">
                <Check size={12} />
              </span>
              Automated PASS, WARN, and REVIEW validation flags
            </li>
            <li>
              <span className="ds-check-ico" aria-hidden="true">
                <Check size={12} />
              </span>
              Inline chunk editor with side-by-side diagram evidence
            </li>
            <li>
              <span className="ds-check-ico" aria-hidden="true">
                <Check size={12} />
              </span>
              One-click JSON export for accepted and verified chunks
            </li>
          </ul>
        </div>

        <span className="ds-login-foot">
          Avaada Group · Solar &amp; Renewable Document Intelligence
        </span>
      </section>

      <section className="ds-login-panel">
        <div className="ds-login-card">
          <span className="ds-login-top" aria-hidden="true" />

          <span className="ds-eyebrow">Workspace sign in</span>

          <h1>Avaada Extraction Pipeline</h1>

          <p className="ds-login-sub">
            Sign in with your organization Google account to access your
            documents and review queue.
          </p>

          <button type="button" className="ds-btn ds-google wide" onClick={onSignIn}>
            <GoogleIcon />
            Continue with Google
          </button>

          <div className="ds-login-note">
            <Lock size={14} />
            <span>
              Access is restricted to authenticated users. Your documents are
              private to your account.
            </span>
          </div>
        </div>
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------
   Setup screen
------------------------------------------------------------------ */

function SetupScreen() {
  return (
    <div className="ds-login">
      <div className="ds-login-card">
        <img
          className="ds-logo"
          src={avaadaLogo}
          alt="Avaada Group"
        />

        <h1>Setup required</h1>

        <p>
          Copy <code>.env.example</code> to <code>.env.local</code>{' '}
          and add your Supabase project URL, publishable key and
          backend API URL.
        </p>

        <p className="ds-warnline">
          Do not put a Supabase service-role key in the frontend.
        </p>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------
   Google icon
------------------------------------------------------------------ */

function GoogleIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 48 48"
      aria-hidden="true"
    >
      <path
        fill="#FFC107"
        d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z"
      />
      <path
        fill="#34A853"
        d="M24 44c5.5 0 10.1-1.8 13.5-4.8l-6.6-5.1c-1.8 1.2-4.1 2-6.9 2-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20 20 0 0 0 24 44Z"
      />
      <path
        fill="#4A90E2"
        d="M12.6 27.7a12 12 0 0 1 0-7.4V15H5.8a20 20 0 0 0 0 18Z"
      />
      <path
        fill="#EA4335"
        d="M24 11.9c3 0 5.7 1 7.8 3.1l5.8-5.8C34.1 5.8 29.5 4 24 4A20 20 0 0 0 5.8 15l6.8 5.3c1.6-4.8 6.1-8.4 11.4-8.4Z"
      />
    </svg>
  )
}

export default App