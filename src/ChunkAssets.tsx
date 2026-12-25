import { useEffect, useState } from 'react'
import { api } from './api'
import type { Chunk, ChunkAsset } from './types'

/** Figures belonging to one chunk. Mounted only while the chunk row is open. */
export default function ChunkAssets({ chunk }: { chunk: Chunk }) {
  const [items, setItems] = useState<ChunkAsset[] | null>(null)
  const [error, setError] = useState('')
  // A string, so a reload of the chunk list does not refetch unchanged figures.
  const paths = (chunk.assets ?? []).join('|')

  useEffect(() => {
    if (!paths) return
    let active = true
    setItems(null)
    setError('')
    api
      .assets(chunk.doc, chunk.key)
      .then((list) => {
        if (active) setItems(list)
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load figures.')
      })
    return () => {
      active = false
    }
  }, [chunk.doc, chunk.key, paths])

  if (!paths) return null

  return (
    <div>
      <span className="ds-lbl">Figures</span>
      {error && <p role="alert">{error}</p>}
      {!error && !items && <p className="ds-muted">Loading figures…</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        {items?.map((item) => (
          <a key={item.url} href={item.url} target="_blank" rel="noreferrer">
            <img
              src={item.url}
              alt={`Figure ${item.name}`}
              style={{ maxWidth: '100%', maxHeight: 320, border: '1px solid #ccc', background: '#fff' }}
            />
          </a>
        ))}
      </div>
    </div>
  )
}
