import { supabase } from './supabase'
import type { Chunk, ChunkAsset, DocumentRecord, Job, Profile } from './types'

const base = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '')

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!base) throw new Error('VITE_API_URL is not configured.')
  const { data: { session } } = await supabase!.auth.getSession()
  if (!session?.access_token) throw new Error('Your session has expired. Sign in again.')
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${session.access_token}`)
  if (!(init.body instanceof FormData) && init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${base}${path}`, { ...init, headers })
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    try { const body = await response.json(); message = body.detail || body.error || body.message || message } catch {}
    throw new Error(message)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  me: () => request<Profile>('/api/me'),
  documents: async () => {
    const r = await request<{ items?: DocumentRecord[] } | DocumentRecord[]>('/api/documents')
    return Array.isArray(r) ? r : r.items ?? []
  },
  items: async () => {
    const r = await request<{ items?: Chunk[] } | Chunk[]>('/api/items')
    return Array.isArray(r) ? r : r.items ?? []
  },
  assets: async (doc: string, key: string) => {
    const query = new URLSearchParams({ doc, key })
    const r = await request<{ items: ChunkAsset[] }>(`/api/assets?${query}`)
    return r.items
  },
  deleteDocument: (doc: string) =>
    request<{ ok: boolean; chunks: number; warning?: string | null }>(
      `/api/documents?${new URLSearchParams({ doc })}`,
      { method: 'DELETE' },
    ),
  accept: (doc: string, key: string, note = '') =>
    request('/api/accept', { method: 'POST', body: JSON.stringify({ doc, key, note }) }),
  deleteChunk: (doc: string, key: string, note = '') =>
    request('/api/delete', { method: 'POST', body: JSON.stringify({ doc, key, note }) }),
  acceptPassed: (doc?: string) =>
    request<{ ok?: boolean; message?: string; count?: number }>('/api/accept-passed', {
      method: 'POST',
      body: JSON.stringify({ doc: doc ?? null }),
    }),
  edit: (doc: string, key: string, body: string, note = '') =>
    request('/api/edit', { method: 'POST', body: JSON.stringify({ doc, key, body, note }) }),
  upload: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<{ job_id?: string; id?: string; doc?: string; message?: string }>('/api/uploads', {
      method: 'POST',
      body: form,
    })
  },
  job: (id: string) => request<Job>(`/api/jobs/${encodeURIComponent(id)}`),
  cancelJob: (id: string) =>
    request(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  source: async (doc: string) => {
    if (!base) throw new Error('VITE_API_URL is not configured.')
    const { data: { session } } = await supabase!.auth.getSession()
    const response = await fetch(`${base}/api/source?doc=${encodeURIComponent(doc)}`, {
      headers: { Authorization: `Bearer ${session?.access_token ?? ''}` },
    })
    if (!response.ok) throw new Error('Could not load original document.')
    return response.blob()
  },
  exportUrl: async (query: string) => {
    if (!base) throw new Error('VITE_API_URL is not configured.')
    const { data: { session } } = await supabase!.auth.getSession()
    const response = await fetch(`${base}/api/export${query}`, {
      headers: { Authorization: `Bearer ${session?.access_token ?? ''}` },
    })
    if (!response.ok) throw new Error('Export failed')
    return response.blob()
  },
  adminUsers: () => request<Profile[]>('/api/admin/users'),
  setRole: (userId: string, role: 'user' | 'admin') =>
    request('/api/admin/users/role', { method: 'POST', body: JSON.stringify({ user_id: userId, role }) }),
}

export function assetUrl(path?: string | null) {
  if (!path) return ''
  if (/^https?:\/\//i.test(path)) return path
  return `${base}${path.startsWith('/') ? path : `/${path}`}`
}