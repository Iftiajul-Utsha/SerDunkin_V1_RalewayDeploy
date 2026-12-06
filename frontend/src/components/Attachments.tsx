import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../state/AppContext'
import type { AttachmentMeta } from '../types'
import { Icon } from './ui'

export const MAX_FILES = 6
const MAX_MB = 10
export const ACCEPT =
  'image/png,image/jpeg,image/webp,image/gif,application/pdf,.pdf,.txt,.md,.markdown,.csv,.tsv,.json,.xml,.yaml,.yml,.html,.htm,.log,.py,.js,.ts,.tsx,.jsx,.css,.sql,.java,.c,.cpp,.h,.cs,.go,.rs,.rb,.php,.sh,.ps1,.ini,.toml,.tex,.srt'

export interface PendingFile {
  key: string
  name: string
  size: number
  isImage: boolean
  preview?: string
  status: 'uploading' | 'ready' | 'error'
  meta?: AttachmentMeta
  error?: string
}

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',', 2)[1] ?? '')
    r.onerror = () => reject(new Error(`Couldn't read ${file.name}.`))
    r.readAsDataURL(file)
  })

export const fileSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/** Files picked for the next message: uploads them straight away so sending is instant. */
export function usePendingFiles() {
  const { toast } = useApp()
  const [files, setFiles] = useState<PendingFile[]>([])
  const filesRef = useRef(files)
  filesRef.current = files

  const add = useCallback(
    async (list: FileList | File[]) => {
      const incoming = Array.from(list)
      const room = MAX_FILES - filesRef.current.length
      if (incoming.length > room) toast(`You can attach up to ${MAX_FILES} files per message.`, 'error')
      for (const file of incoming.slice(0, Math.max(0, room))) {
        const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`
        const isImage = file.type.startsWith('image/')
        if (file.size > MAX_MB * 1024 * 1024) {
          toast(`${file.name} is larger than ${MAX_MB} MB.`, 'error')
          continue
        }
        const item: PendingFile = { key, name: file.name || 'pasted-image.png', size: file.size, isImage, status: 'uploading' }
        if (isImage) item.preview = URL.createObjectURL(file)
        setFiles((prev) => [...prev, item])
        try {
          const data = await toBase64(file)
          const meta = await api.uploadAttachment(item.name, file.type || '', data)
          setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: 'ready', meta } : f)))
        } catch (e) {
          const msg = (e as Error).message
          toast(msg, 'error')
          setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: 'error', error: msg } : f)))
        }
      }
    },
    [toast],
  )

  const remove = useCallback((key: string) => {
    const f = filesRef.current.find((x) => x.key === key)
    if (f?.preview) URL.revokeObjectURL(f.preview)
    if (f?.meta) void api.deleteAttachment(f.meta.id).catch(() => undefined)
    setFiles((prev) => prev.filter((x) => x.key !== key))
  }, [])

  /** Hand the uploaded files to a sent message and empty the tray (files stay on the server). */
  const take = useCallback(() => {
    const ready = filesRef.current.filter((f) => f.status === 'ready' && f.meta).map((f) => f.meta as AttachmentMeta)
    for (const f of filesRef.current) if (f.preview) URL.revokeObjectURL(f.preview)
    setFiles([])
    return ready
  }, [])

  useEffect(() => () => filesRef.current.forEach((f) => f.preview && URL.revokeObjectURL(f.preview)), [])

  return {
    files,
    add,
    remove,
    take,
    uploading: files.some((f) => f.status === 'uploading'),
    ready: files.filter((f) => f.status === 'ready').length,
    hasImage: files.some((f) => f.isImage && f.status !== 'error'),
  }
}

export function AttachmentTray({ files, onRemove }: { files: PendingFile[]; onRemove: (key: string) => void }) {
  if (!files.length) return null
  return (
    <ul className="attach-tray" aria-label="Attached files">
      {files.map((f) => (
        <li key={f.key} className="attach-chip" data-status={f.status} title={f.error || f.name}>
          {f.preview ? (
            <img src={f.preview} alt="" className="attach-thumb" />
          ) : (
            <span className="attach-thumb attach-icon" aria-hidden="true">
              <Icon name={f.name.toLowerCase().endsWith('.pdf') ? 'document' : 'file'} size={16} />
            </span>
          )}
          <span className="attach-name">
            <strong>{f.name}</strong>
            <small>
              {f.status === 'uploading'
                ? 'Uploading…'
                : f.status === 'error'
                  ? 'Failed'
                  : f.meta?.kind === 'pdf'
                    ? `PDF · ${f.meta.pages} page${f.meta.pages === 1 ? '' : 's'}`
                    : fileSize(f.size)}
            </small>
          </span>
          <button type="button" className="attach-x" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f.key)}>
            <Icon name="close" size={12} />
          </button>
        </li>
      ))}
    </ul>
  )
}

export function parseAttachments(raw: string | undefined): AttachmentMeta[] {
  if (!raw || raw === '[]') return []
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? (v as AttachmentMeta[]) : []
  } catch {
    return []
  }
}

/** Files shown on a sent message: image thumbnails and file chips that open the file. */
export function MessageAttachments({ items }: { items: AttachmentMeta[] }) {
  if (!items.length) return null
  return (
    <div className="message-attachments">
      {items.map((a) =>
        a.kind === 'image' ? (
          <a key={a.id} href={api.attachmentUrl(a.id)} target="_blank" rel="noreferrer" className="msg-image" title={a.name}>
            <img src={api.attachmentUrl(a.id)} alt={a.name} loading="lazy" />
          </a>
        ) : (
          <a key={a.id} href={api.attachmentUrl(a.id)} target="_blank" rel="noreferrer" className="msg-file" title={`Open ${a.name}`}>
            <Icon name={a.kind === 'pdf' ? 'document' : 'file'} size={14} />
            <span>{a.name}</span>
            <small>{fileSize(a.size)}</small>
          </a>
        ),
      )}
    </div>
  )
}
