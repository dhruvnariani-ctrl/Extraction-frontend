export type Role = 'user' | 'admin'
export interface Profile { id: string; email: string; role: Role; created_at?: string }
export interface Chunk {
  doc: string; key: string; kind?: string; validation_status?: string; review_status?: string
  reasons?: string[]; location?: string; section?: string; text: string; original_text?: string
  decision?: string | null; history?: Array<Record<string, unknown>>; element_ids?: string[]
  evidence?: string | null; source_file?: string; has_original?: boolean; source_type?: string
  assets?: string[]
  chunk_number?: number
}
export interface ChunkAsset { name: string; url: string }
export interface DocumentRecord { id?: string; name: string; filename?: string; status?: string; chunks?: number; owner_id?: string; created_at?: string }
export interface Job { id: string; status: string; progress?: number | null; stage?: string | null; error?: string | null; document_id?: string }