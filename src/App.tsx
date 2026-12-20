import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase, supabaseConfigured } from './supabase'
import { api, assetUrl } from './api'
import type { Chunk, Profile } from './types'
import { Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Copy, FileText, LogOut, Pencil, RefreshCw, Search, Shield, ShieldCheck, Trash2, UploadCloud, X } from 'lucide-react'
import avaadaLogo from './assets/avaada-logo.png'
import './studio.css'

const PAGE_SIZES = [5, 10, 15, 20, 50, 100] // page-size choices
const DEFAULT_PAGE_SIZE = 5                 // change to set the starting page size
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
  c.decision === 'ACCEPTED' ? 'ACCEPTED' : c.review_status === 'HELD' ? 'HELD' : (c.validation_status || 'UNKNOWN')
const needsReview = (c: Chunk) =>
  c.decision !== 'ACCEPTED' && (c.validation_status === 'WARN' || c.validation_status === 'REVIEW' || c.review_status === 'HELD')

function App() {
  const [sessionUser, setSessionUser] = useState<any>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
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
  const [users, setUsers] = useState<Profile[]>([])
  const [userSearch, setUserSearch] = useState('')
  const [savingRole, setSavingRole] = useState('')

  // ---- auth & data loading ----
  useEffect(() => {
    if (!supabase) { setAuthLoading(false); return }
    supabase.auth.getSession().then(({ data }) => { setSessionUser(data.session?.user ?? null); setAuthLoading(false) })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => { setSessionUser(s?.user ?? null); setProfile(null) })
    return () => subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (sessionUser) void loadProfile()
    else { setProfile(null); setChunks([]) }
  }, [sessionUser?.id])
  async function loadProfile() {
    try { setProfile(await api.me()) } catch (e: any) { setError(e.message) }
  }
  async function load() {
    setLoading(true); setError('')
    try {
      const list = await api.items()
      setChunks(list)
      if (!selectedDoc && list.length) setSelectedDoc(list[0].doc)
    } catch (e: any) { setError(e.message) } finally { setLoading(false) }
  }
  useEffect(() => { if (profile) void load() }, [profile?.id])
  async function loadUsers() {
    try { setUsers(await api.adminUsers()) } catch (e: any) { setError(e.message) }
  }
  useEffect(() => { if (tab === 'admin' && profile?.role === 'admin') void loadUsers() }, [tab, profile?.role])

  // ---- derived data ----
  const docs = useMemo(() => Array.from(new Set(chunks.map(c => c.doc))).sort((a, b) => a.localeCompare(b)), [chunks])
  const docChunks = useMemo(() => chunks.filter(c => !selectedDoc || c.doc === selectedDoc), [chunks, selectedDoc])
  const visible = useMemo(() => chunks.filter(c =>
    (!selectedDoc || c.doc === selectedDoc) &&
    (showAccepted || c.decision !== 'ACCEPTED') &&
    (status === 'ALL' || (status === 'ACCEPTED' ? c.decision === 'ACCEPTED' : c.validation_status === status || c.review_status === status)) &&
    (kind === 'ALL' || c.kind === kind) &&
    (!query || [c.doc, c.key, c.text, c.section, c.location, ...(c.reasons ?? [])].join(' ').toLowerCase().includes(query.toLowerCase()))
  ), [chunks, selectedDoc, showAccepted, status, kind, query])
  const kinds = useMemo(() => Array.from(new Set(chunks.map(c => c.kind).filter(Boolean))).sort(), [chunks])

  // Chunk table paging
  const pages = Math.max(1, Math.ceil(visible.length / pageSize))
  const currentPage = Math.min(page, pages)
  const pageItems = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  // Document list paging (Upload tab)
  const docPages = Math.max(1, Math.ceil(docs.length / pageSize))
  const docCurrent = Math.min(docPage, docPages)
  const docItems = docs.slice((docCurrent - 1) * pageSize, docCurrent * pageSize)

  // Reset to page 1 whenever the view changes
  useEffect(() => { setPage(1) }, [selectedDoc, query, status, kind, showAccepted, pageSize])
  useEffect(() => { setDocPage(1) }, [pageSize])

  const reviewCount = chunks.filter(needsReview).length
  const counts = { PASS: 0, WARN: 0, REVIEW: 0, HELD: 0, ACCEPTED: 0 } as Record<string, number>
  docChunks.forEach(c => { const s = statusOf(c); if (s in counts) counts[s]++ })

  function toggleOpen(k: string) {
    setOpenKeys(prev => { const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n })
  }

  // ---- actions ----
  async function upload(file?: File) {
    if (!file) return
    if (file.size > MAX_UPLOAD_BYTES) { setError('File exceeds the 100 MB upload limit.'); return }
    setUploading(true); setUploadMessage('Uploading and queueing extraction…'); setError('')
    try {
      const result: any = await api.upload(file)
      const jobId = result.job_id || result.id
      setUploadMessage(result.message || `Upload accepted${jobId ? ` · job ${jobId}` : ''}.`)
      if (jobId) {
        for (let i = 0; i < 180; i++) {
          await new Promise(r => setTimeout(r, 3000))
          const j: any = await api.job(jobId)
          const s = String(j.status).toLowerCase()
          setUploadMessage(`Extraction ${j.status}${j.progress != null ? ` · ${j.progress}%` : ''}`)
          if (s === 'failed') throw new Error(j.error || 'Extraction failed')
          if (['completed', 'complete', 'succeeded'].includes(s)) break
        }
      }
      await load()
      setNotice('Document extracted and added to your library.')
    } catch (e: any) { setError(e.message); setUploadMessage('') } finally { setUploading(false) }
  }
  async function exportChunks(mode: 'accepted' | 'file' | 'all') {
    const query = mode === 'accepted' ? '?reviewed=1' : mode === 'file' ? `?doc=${encodeURIComponent(selectedDoc)}` : ''
    const name = mode === 'accepted' ? 'pagewise_accepted_chunks.json'
      : mode === 'file' ? `${selectedDoc}_chunks.json` : 'pagewise_all_chunks.json'
    try {
      const blob = await api.exportUrl(query)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      URL.revokeObjectURL(url)
    } catch (e: any) { setError(e.message) }
  }
  async function acceptPassed() {
    const scope = selectedDoc || 'all your documents'
    if (!window.confirm(`Accept all PASS chunks in ${scope}?`)) return
    try {
      const j = await api.acceptPassed(selectedDoc || undefined)
      setNotice(j.message || 'Done.')
      await load()
    } catch (e: any) { setError(e.message) }
  }
  async function signIn() {
    if (!supabase) return
    await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } })
  }
  async function signOut() { await supabase?.auth.signOut() }
  async function changeRole(user: Profile, role: 'user' | 'admin') {
    setSavingRole(user.id)
    try { await api.setRole(user.id, role); await loadUsers(); setNotice(`${user.email} is now ${role}.`) }
    catch (e: any) { setError(e.message) } finally { setSavingRole('') }
  }

  // ---- gates ----
  if (authLoading) return <div className="ds-center">Loading Pagewise…</div>
  if (!supabaseConfigured) return <SetupScreen />
  if (!sessionUser) return <LoginPage onSignIn={signIn} />

  const isAdmin = profile?.role === 'admin'
  const filteredUsers = users.filter(u => u.email.toLowerCase().includes(userSearch.toLowerCase()))

  return (
    <div className="ds-app">
      <AppHeader
        tab={tab}
        setTab={setTab}
        isAdmin={isAdmin}
        role={profile?.role || 'member'}
        name={sessionUser.user_metadata?.full_name}
        email={sessionUser.email}
        onRefresh={load}
        onSignOut={signOut} />

      <main className="ds-wrap ds-main">
        {(error || notice) && (
          <div className={error ? 'ds-alert error' : 'ds-alert success'}>
            {error ? <CircleAlert size={16} /> : <Check size={16} />}
            <span>{error || notice}</span>
            <button className="ds-icon-btn sm" onClick={() => { setError(''); setNotice('') }}><X size={14} /></button>
          </div>
        )}

        {/* ============ ALL CHUNKS: filters 30% | chunks 70% ============ */}
        {tab === 'chunks' && (
          <div className="ds-layout">
            <aside className="ds-side">
              <section className="ds-panel ds-filters">
                <div className="ds-fgrid">
                  <label className="ds-fld s-search"><span className="ds-lbl">Search</span>
                    <div className="ds-inputwrap"><Search size={16} /><input type="search" placeholder="Search chunks, sections, reasons…" value={query} onChange={e => setQuery(e.target.value)} /></div>
                  </label>
                  <label className="ds-fld s-doc"><span className="ds-lbl">Document</span>
                    <select value={selectedDoc} onChange={e => { setSelectedDoc(e.target.value); setOpenKeys(new Set()) }}>
                      <option value="">All documents</option>
                      {docs.map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </label>
                  <label className="ds-fld s-status"><span className="ds-lbl">Status</span>
                    <select value={status} onChange={e => setStatus(e.target.value)}>
                      <option value="ALL">All statuses</option><option>PASS</option><option>WARN</option><option>REVIEW</option><option>HELD</option><option>ACCEPTED</option>
                    </select>
                  </label>
                  <label className="ds-fld s-kind"><span className="ds-lbl">Type</span>
                    <select value={kind} onChange={e => setKind(e.target.value)}>
                      <option value="ALL">All</option>{kinds.map(k => <option key={k}>{k}</option>)}
                    </select>
                  </label>
                  <div className="ds-fact end">
                    <button className="ds-btn" onClick={() => setOpenKeys(new Set(pageItems.map(keyOf)))}>Expand</button>
                    <button className="ds-btn" onClick={() => setOpenKeys(new Set())}>Collapse</button>
                    <button className="ds-btn" onClick={acceptPassed}>Accept all PASS</button>
                    <button className="ds-btn" onClick={() => exportChunks('accepted')}>Export accepted</button>
                    <button className="ds-btn" onClick={() => exportChunks('file')} disabled={!selectedDoc}>File JSON</button>
                    <button className="ds-btn primary" onClick={() => exportChunks('all')}>All files JSON</button>
                  </div>
                </div>
              </section>
            </aside>

            <div className="ds-content">
              <div className="ds-countbar">
                <p>Showing {visible.length} of {docChunks.length} chunks{selectedDoc ? '' : ` across ${docs.length} document(s)`}</p>
                <div className="ds-legend">
                  <span><i className="ds-dot ok" />{counts.PASS} PASS</span>
                  <span><i className="ds-dot warn" />{counts.WARN} WARN</span>
                  <span><i className="ds-dot err" />{counts.REVIEW} REVIEW</span>
                  <span><i className="ds-dot" />{counts.HELD} HELD</span>
                  <span><i className="ds-dot acc" />{counts.ACCEPTED} ACCEPTED</span>
                  <label className="ds-check"><input type="checkbox" checked={showAccepted} onChange={e => setShowAccepted(e.target.checked)} /> Include accepted</label>
                </div>
              </div>

              <section className="ds-panel">
                <div className="ds-thead ds-grid-row">
                  <div className="ds-cfirst"><span style={{ width: 16 }} />Content</div>
                  <div>Status</div><div>Type</div><div>Document</div>
                  <div className="r">Page</div><div className="r">Tokens</div><div className="r">Elements</div>
                </div>
                {loading ? <div className="ds-empty">Loading chunks…</div>
                  : pageItems.length === 0 ? <div className="ds-empty">{chunks.length === 0 ? 'No chunks yet. Upload a document to start.' : 'No chunks match the current filters.'}</div>
                  : pageItems.map(c => (
                    <ChunkRow key={keyOf(c)} chunk={c} open={openKeys.has(keyOf(c))} isAdmin={isAdmin}
                      onToggle={() => toggleOpen(keyOf(c))}
                      onDone={load}
                      onNotice={setNotice}
                      onError={setError} />
                  ))}
                <Pager total={visible.length} page={currentPage} pages={pages} pageSize={pageSize}
                  onPage={setPage} onPageSize={setPageSize} />
              </section>
            </div>
          </div>
        )}

        {/* ============ UPLOAD: upload 30% | documents 70% ============ */}
        {tab === 'documents' && (
          <div className="ds-layout">
            <aside className="ds-side">
              <details className="ds-panel ds-upload" open>
                <summary>
                  <div className="ds-sumleft"><span className="ds-chev">›</span><h2>Upload a document</h2></div>
                  <span className="ds-badge">{uploading ? 'Processing…' : 'Pipeline connected'}</span>
                </summary>
                <div className="ds-ubody">
                  <div className="ds-dropzone">
                    <div className="ds-fileinfo"><FileText size={20} /><span>{uploadMessage || 'PDF, DOCX, XLSX, PPTX, CSV, XML, TXT or image'}</span></div>
                    <label className={`ds-btn primary ${uploading ? 'disabled' : ''}`}>
                      <UploadCloud size={16} />{uploading ? 'Processing…' : 'Upload & extract'}
                      <input type="file" hidden disabled={uploading}
                        accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.docx,.xlsx,.pptx,.csv,.xml,.txt"
                        onChange={e => { void upload(e.target.files?.[0]); e.currentTarget.value = '' }} />
                    </label>
                  </div>
                </div>
              </details>
            </aside>

            <div className="ds-content">
              <section className="ds-panel">
                <div className="ds-panel-head">
                  <div><h3>Documents</h3></div>
                  <span className="ds-mono ds-muted">{docs.length} doc(s) · {chunks.length} chunks · {reviewCount} need review</span>
                </div>
                {loading ? <div className="ds-empty">Loading documents…</div>
                  : docs.length === 0 ? <div className="ds-empty"><FileText size={28} /><b>No documents yet</b><span>Upload a file to start an extraction.</span></div>
                  : docItems.map(doc => {
                    const rows = chunks.filter(c => c.doc === doc)
                    const pending = rows.filter(needsReview).length
                    const accepted = rows.filter(c => c.decision === 'ACCEPTED').length
                    return (
                      <button key={doc} className="ds-docrow" onClick={() => { setSelectedDoc(doc); setOpenKeys(new Set()); setTab('chunks') }}>
                        <div className="ds-doc-icon"><FileText size={18} /></div>
                        <div className="ds-doc-info"><b className="truncate">{doc}</b><span>{rows.length} chunks · {rows[0]?.source_type?.toUpperCase() || 'DOCUMENT'}</span></div>
                        <div className="ds-doc-metrics"><span>{pending} need review</span><span>{accepted} accepted</span></div>
                        <ChevronRight size={16} className="ds-muted" />
                      </button>
                    )
                  })}
                {docs.length > 0 && (
                  <Pager total={docs.length} page={docCurrent} pages={docPages} pageSize={pageSize}
                    onPage={setDocPage} onPageSize={setPageSize} />
                )}
              </section>
            </div>
          </div>
        )}

        {/* ============ USER ACCESS: controls 30% | users 70% ============ */}
        {tab === 'admin' && isAdmin && (
          <div className="ds-layout">
            <aside className="ds-side">
              <section className="ds-panel">
                <div className="ds-panel-head">
                  <div><h3>Manage user access</h3><p>Grant or revoke administrator access.</p></div>
                  <ShieldCheck size={20} />
                </div>
                <div className="ds-admin-note">Admin access is assigned by the backend, not by the browser. Keep at least one trusted administrator.</div>
                <div className="ds-inputwrap ds-usersearch"><Search size={16} /><input type="search" placeholder="Search by email…" value={userSearch} onChange={e => setUserSearch(e.target.value)} /></div>
              </section>
            </aside>

            <div className="ds-content">
              <section className="ds-panel">
                <div className="ds-table">
                  <div className="ds-table-head"><span>User</span><span>Role</span><span>Access</span></div>
                  {filteredUsers.map(u => (
                    <div className="ds-table-row" key={u.id}>
                      <div><b>{u.email}</b><small>{u.id}</small></div>
                      <span className={u.role === 'admin' ? 'ds-role-admin' : 'ds-role-member'}>{u.role}</span>
                      <div>
                        <button className={`ds-btn sm ${u.role === 'admin' ? '' : 'primary'}`}
                          disabled={savingRole === u.id || u.id === profile?.id}
                          onClick={() => changeRole(u, u.role === 'admin' ? 'user' : 'admin')}>
                          {savingRole === u.id ? 'Saving…' : u.role === 'admin' ? 'Remove admin' : 'Make admin'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                {users.length === 0 && <div className="ds-empty">No users returned by the backend.</div>}
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

/* ---------- chunk row: collapsible, edit + accept inside ---------- */
function ChunkRow({ chunk, open, isAdmin, onToggle, onDone, onNotice, onError }: {
  chunk: ChunkWithOriginal; open: boolean; isAdmin: boolean
  onToggle: () => void; onDone: () => void
  onNotice: (m: string) => void; onError: (m: string) => void
}) {
  const [text, setText] = useState(chunk.text)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  useEffect(() => { setText(chunk.text) }, [chunk.text])

  const st = statusOf(chunk)
  const locked = !isAdmin && chunk.decision === 'ACCEPTED'
  const page = pageOf(chunk.location)
  const elements = chunk.element_ids?.length ?? 0
  const preview = chunk.text.replace(/\s+/g, ' ').trim().slice(0, 160)

  async function save() {
    if (!text.trim()) return onError('The edited text is empty.')
    setBusy('save')
    try {
      await api.edit(chunk.doc, chunk.key, text.trim(), note)
      onNotice('Edit saved. Review and accept it when ready.')
      onDone()
    } catch (e: any) { onError(e.message) } finally { setBusy('') }
  }
  async function accept() {
    setBusy('accept')
    try {
      await api.accept(chunk.doc, chunk.key, note)
      onNotice('Chunk accepted.')
      onDone()
    } catch (e: any) { onError(e.message) } finally { setBusy('') }
  }

  async function remove() {
    if (!window.confirm('Delete this chunk from the library? The extracted file itself is not changed.')) return
    setBusy('delete')
    try {
      await api.deleteChunk(chunk.doc, chunk.key, note)
      onNotice('Chunk deleted.')
      onDone()
    } catch (e: any) { onError(e.message) } finally { setBusy('') }
  }

  return (
    <div className="ds-chunk">
      <button className="ds-row ds-grid-row" aria-expanded={open} onClick={onToggle}>
        <div className="ds-cfirst">
          <ChevronRight size={16} className={`ds-chev ${open ? 'open' : ''}`} />
          <span className="ds-ctext">{preview || '(empty chunk)'}</span>
        </div>
        <div><span className={`ds-status ds-st-${st.toLowerCase()}`}>{st}</span></div>
        <div><span className="ds-badge">{chunk.kind || 'chunk'}</span></div>
        <div className="ds-cdoc" title={chunk.doc}>{chunk.doc}</div>
        <div className="ds-num">{page ? `p. ${page}` : '—'}</div>
        <div className="ds-num">{tokensOf(chunk.text)}</div>
        <div className="ds-num">{elements}</div>
      </button>

      {open && (
        <div className="ds-detail">
          <div className="ds-dgrid">
            <div>
              <div className="ds-dhead">
                <span className="ds-lbl">Extracted chunk content</span>
                <button className="ds-btn sm" onClick={() => navigator.clipboard.writeText(chunk.text)}><Copy size={14} /> Copy text</button>
              </div>
              <textarea className="ds-textarea" value={text} onChange={e => setText(e.target.value)} rows={8} disabled={locked} />
              <label className="ds-fld"><span className="ds-lbl">Review note (optional)</span>
                <input className="ds-input" value={note} onChange={e => setNote(e.target.value)} placeholder="Add a reason or review note…" />
              </label>
              <div className="ds-actions">
                <button className="ds-btn sm primary" disabled={locked || busy !== ''} onClick={save}><Pencil size={14} /> Save edit</button>
                <button className="ds-btn sm" disabled={chunk.decision === 'ACCEPTED' || busy !== ''} onClick={accept}><Check size={14} /> Accept chunk</button>
                <button className="ds-btn sm danger" disabled={locked || busy !== ''} onClick={remove}><Trash2 size={14} /> Delete chunk</button>
              </div>
              {(chunk.reasons?.length ?? 0) > 0 && (
                <div className="ds-warn">
                  <CircleAlert size={16} />
                  <ul>{(chunk.reasons ?? []).map((r, i) => <li key={i}>{r}</li>)}</ul>
                </div>
              )}
              {chunk.original_text && (
                <details className="ds-orig">
                  <summary>Original extracted text</summary>
                  <pre>{chunk.original_text}</pre>
                </details>
              )}
              {(chunk.history?.length ?? 0) > 0 && (
                <details className="ds-orig">
                  <summary>Review history ({chunk.history?.length ?? 0})</summary>
                  {(chunk.history ?? []).map((h, i) => <pre key={i}>{JSON.stringify(h, null, 2)}</pre>)}
                </details>
              )}
            </div>
            <aside className="ds-meta">
              {chunk.evidence && (
                <div>
                  <span className="ds-lbl">Evidence / diagram</span>
                  <a href={assetUrl(chunk.evidence)} target="_blank" rel="noreferrer">
                    <img className="ds-evidence" src={assetUrl(chunk.evidence)} alt="Chunk evidence" />
                  </a>
                </div>
              )}
              <div className="ds-lbl">Chunk metadata</div>
              <dl>
                <dt>Location</dt><dd>{chunk.location || '—'}</dd>
                <dt>Section</dt><dd>{chunk.section || '—'}</dd>
                <dt>Elements</dt><dd>{elements}</dd>
                <dt>Char length</dt><dd>{chunk.text.length.toLocaleString()} chars</dd>
                <dt>Decision</dt><dd>{chunk.decision || 'Pending'}</dd>
                <dt>Chunk ID</dt><dd>{chunk.key}</dd>
              </dl>
              {chunk.has_original && (
                <button className="ds-btn sm" onClick={() => api.source(chunk.doc).then(b => window.open(URL.createObjectURL(b), '_blank', 'noopener,noreferrer'))}>
                  <FileText size={14} /> Open original document
                </button>
              )}
            </aside>
          </div>
        </div>
      )}
    </div>
  )
}

/* ---------- pager: 5 / 10 / 15 / 20 / 50 / 100, default from DEFAULT_PAGE_SIZE ---------- */
function Pager({ total, page, pages, pageSize, onPage, onPageSize }: {
  total: number; page: number; pages: number; pageSize: number
  onPage: (p: number) => void; onPageSize: (n: number) => void
}) {
  const from = total ? (page - 1) * pageSize + 1 : 0
  const to = Math.min(total, page * pageSize)
  return (
    <div className="ds-pager">
      <span>Showing {from}–{to} of {total}</span>
      <div className="ds-pctl">
        <label className="ds-psize">Rows per page
          <select value={pageSize} onChange={e => onPageSize(Number(e.target.value))}>
            {PAGE_SIZES.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button className="ds-btn sm" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={14} /> Previous</button>
        <span className="ds-mono">Page {page} of {pages}</span>
        <button className="ds-btn sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next <ChevronRight size={14} /></button>
      </div>
    </div>
  )
}

/* ---------- header: brand, tabs, user menu ---------- */
function AppHeader({ tab, setTab, isAdmin, role, name, email, onRefresh, onSignOut }: {
  tab: Tab; setTab: (t: Tab) => void; isAdmin: boolean; role: string
  name?: string; email?: string; onRefresh: () => void; onSignOut: () => void
}) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  // Close the menu on outside click or Escape
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const tabs: { id: Tab; label: string }[] = [
    { id: 'chunks', label: isAdmin ? 'All chunks' : 'Your chunks' },
    { id: 'documents', label: 'Upload' },
    ...(isAdmin ? [{ id: 'admin' as Tab, label: 'User access' }] : []),
  ]
  const displayName = name || email || 'Signed in'
  const initial = displayName.charAt(0).toUpperCase()
  const RoleIcon = isAdmin ? ShieldCheck : Shield

  return (
    <header className="ds-header">
      <div className="ds-topline" />
      <div className="ds-wrap ds-headrow">
        <div className="ds-brand">
          <img className="ds-logo" src={avaadaLogo} alt="Avaada Group" />
          <div className="ds-sep">
            <h1>Avaada Extraction Pipeline</h1>
          </div>
        </div>

        <nav className="ds-segment" role="tablist" aria-label="Studio views">
          {tabs.map(t => (
            <button key={t.id} role="tab" aria-selected={tab === t.id}
              className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>

        <div className="ds-menu" ref={menuRef}>
          <button className="ds-user" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
            <span className="ds-avatar" aria-hidden="true">{initial}</span>
            <span className="ds-user-meta">
              <b>{displayName}</b>
              <span className="ds-role-tag"><RoleIcon size={12} />{role}</span>
            </span>
            <ChevronDown size={14} className={`ds-caret ${open ? 'open' : ''}`} />
          </button>

          {open && (
            <div className="ds-dropdown" role="menu">
              <div className="ds-dd-head">
                <b>{displayName}</b>
                {email && email !== displayName && <span>{email}</span>}
                <span className="ds-role-tag"><RoleIcon size={12} />{isAdmin ? 'Admin' : 'Member'}</span>
              </div>
              <button role="menuitem" className="ds-dd-item" onClick={() => { setOpen(false); onRefresh() }}>
                <RefreshCw size={15} /> Refresh
              </button>
              <button role="menuitem" className="ds-dd-item danger" onClick={() => { setOpen(false); onSignOut() }}>
                <LogOut size={15} /> Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

/* ---------- login: centred card ---------- */
function LoginPage({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="ds-login">
      <div className="ds-login-card ds-login-compact">
        <img className="ds-logo" src={avaadaLogo} alt="Avaada Group" />
        <h1>Avaada Extraction Pipeline</h1>
        <p>Review extracted content, validate relationships and manage document quality in one workspace.</p>
        <button className="ds-btn primary wide" onClick={onSignIn}><GoogleIcon />Continue with Google</button>
        <small>Access is restricted to authenticated users. Your documents are private to your account.</small>
      </div>
    </div>
  )
}

function SetupScreen() {
  return (
    <div className="ds-login">
      <div className="ds-login-card">
        <img className="ds-logo" src={avaadaLogo} alt="Avaada Group" />
        <h1>Setup required</h1>
        <p>Copy <code>.env.example</code> to <code>.env.local</code> and add your Supabase project URL, publishable key and backend API URL.</p>
        <p className="ds-warnline">Do not put a Supabase service-role key in the frontend.</p>
      </div>
    </div>
  )
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z" />
      <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.8l-6.6-5.1c-1.8 1.2-4.1 2-6.9 2-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20 20 0 0 0 24 44Z" />
      <path fill="#4A90E2" d="M12.6 27.7a12 12 0 0 1 0-7.4V15H5.8a20 20 0 0 0 0 18Z" />
      <path fill="#EA4335" d="M24 11.9c3 0 5.7 1 7.8 3.1l5.8-5.8C34.1 5.8 29.5 4 24 4A20 20 0 0 0 5.8 15l6.8 5.3c1.6-4.8 6.1-8.4 11.4-8.4Z" />
    </svg>
  )
}

export default App