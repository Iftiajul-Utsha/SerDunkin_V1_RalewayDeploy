import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { ObjectState } from '../types'

interface UseVoiceOptions {
  sessionId: string | null
  memoryEnabled: boolean
  onSessionResolved?: (id: string) => void
  onTurnComplete?: (sessionId: string | null) => void
  onObjectState?: (state: ObjectState) => void
  onError?: (msg: string) => void
}

function float32ToInt16Base64(input: Float32Array, inputRate: number, targetRate = 16000): string {
  const ratio = inputRate / targetRate
  const outLen = Math.max(1, Math.floor(input.length / ratio))
  const pcm = new Int16Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const srcIdx = Math.min(input.length - 1, Math.floor(i * ratio))
    const s = Math.max(-1, Math.min(1, input[srcIdx]))
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff
  }
  const bytes = new Uint8Array(pcm.buffer)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i])
  }
  return btoa(bin)
}

function base64ToFloat32(b64: string): Float32Array {
  const bin = atob(b64)
  const len = bin.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i)
  }
  const view = new DataView(bytes.buffer)
  const samples = new Float32Array(Math.floor(len / 2))
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true) / 32768
  }
  return samples
}

export function useVoiceSession(opts: UseVoiceOptions) {
  const [active, setActive] = useState(false)
  const [status, setStatus] = useState<'idle' | 'connecting' | 'listening' | 'speaking'>('idle')
  const [inputTranscript, setInputTranscript] = useState('')
  const [outputTranscript, setOutputTranscript] = useState('')

  const wsRef = useRef<WebSocket | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const procRef = useRef<ScriptProcessorNode | null>(null)
  const playCtxRef = useRef<AudioContext | null>(null)
  const nextPlayTimeRef = useRef(0)
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([])
  const optionsRef = useRef(opts)
  const startTokenRef = useRef(0)
  const startingRef = useRef(false)
  optionsRef.current = opts
  const resolvedSessionRef = useRef<string | null>(opts.sessionId)
  resolvedSessionRef.current = opts.sessionId

  const clearPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop()
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current = []
    nextPlayTimeRef.current = 0
  }, [])

  const stop = useCallback(() => {
    startTokenRef.current += 1
    startingRef.current = false
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'stop' }))
      }
      wsRef.current?.close()
    } catch {
      // ignore
    }
    wsRef.current = null

    procRef.current?.disconnect()
    procRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close()
    }
    audioCtxRef.current = null

    clearPlayback()
    if (playCtxRef.current && playCtxRef.current.state !== 'closed') {
      void playCtxRef.current.close()
    }
    playCtxRef.current = null

    setActive(false)
    setStatus('idle')
    optionsRef.current.onObjectState?.('idle')
  }, [clearPlayback])

  useEffect(() => {
    return () => {
      stop()
    }
  }, [stop])

  const playPcmChunk = useCallback((b64: string, sampleRate: number) => {
    if (!playCtxRef.current || playCtxRef.current.state === 'closed') {
      playCtxRef.current = new AudioContext({ sampleRate })
      nextPlayTimeRef.current = playCtxRef.current.currentTime
    }
    const ctx = playCtxRef.current
    if (ctx.state === 'suspended') {
      void ctx.resume()
    }
    const samples = base64ToFloat32(b64)
    if (samples.length === 0) return

    const buf = ctx.createBuffer(1, samples.length, sampleRate)
    buf.getChannelData(0).set(samples)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(ctx.destination)

    const now = ctx.currentTime
    const startAt = Math.max(now, nextPlayTimeRef.current)
    src.start(startAt)
    nextPlayTimeRef.current = startAt + buf.duration
    activeSourcesRef.current.push(src)
    src.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== src)
    }
  }, [])

  const start = useCallback(async () => {
    if (active || startingRef.current) return
    startingRef.current = true
    const startToken = ++startTokenRef.current
    setInputTranscript('')
    setOutputTranscript('')
    setStatus('connecting')
    optionsRef.current.onObjectState?.('thinking')

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access is unavailable in this browser.')
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      })
      if (startToken !== startTokenRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream

      const ws = new WebSocket(
        api.voiceWsUrl(optionsRef.current.sessionId, optionsRef.current.memoryEnabled),
      )
      wsRef.current = ws

      ws.onmessage = (ev) => {
        if (wsRef.current !== ws) return
        let msg: Record<string, unknown>
        try {
          msg = JSON.parse(ev.data)
        } catch {
          return
        }
        const mtype = msg.type
        if (mtype === 'session' && typeof msg.id === 'string') {
          resolvedSessionRef.current = msg.id
          optionsRef.current.onSessionResolved?.(msg.id)
        } else if (mtype === 'ready') {
          startingRef.current = false
          setActive(true)
          setStatus('listening')
          optionsRef.current.onObjectState?.('listening')
        } else if (mtype === 'input_transcript') {
          setInputTranscript((prev) => (prev ? `${prev} ${String(msg.text || '')}` : String(msg.text || '')))
        } else if (mtype === 'output_transcript') {
          setStatus('speaking')
          optionsRef.current.onObjectState?.('speaking')
          setOutputTranscript((prev) => (prev ? `${prev}${String(msg.text || '')}` : String(msg.text || '')))
        } else if (mtype === 'audio' && typeof msg.data === 'string') {
          setStatus('speaking')
          optionsRef.current.onObjectState?.('speaking')
          playPcmChunk(msg.data, Number(msg.sampleRate || 24000))
        } else if (mtype === 'interrupted') {
          clearPlayback()
          setStatus('listening')
          optionsRef.current.onObjectState?.('listening')
        } else if (mtype === 'turn_complete') {
          setStatus('listening')
          optionsRef.current.onObjectState?.('listening')
          optionsRef.current.onTurnComplete?.(resolvedSessionRef.current)
        } else if (mtype === 'error') {
          optionsRef.current.onError?.(String(msg.message || 'Voice error'))
          stop()
        }
      }

      ws.onerror = () => {
        optionsRef.current.onError?.('Voice WebSocket connection failed.')
        stop()
      }

      ws.onclose = () => {
        if (wsRef.current === ws) {
          stop()
        }
      }

      ws.onopen = () => {
        if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return
        try {
          const audioCtx = new AudioContext()
          audioCtxRef.current = audioCtx
          const source = audioCtx.createMediaStreamSource(stream)
          const processor = audioCtx.createScriptProcessor(2048, 1, 1)
          procRef.current = processor

          processor.onaudioprocess = (e) => {
            if (ws.readyState !== WebSocket.OPEN) return
            const ch = e.inputBuffer.getChannelData(0)
            const b64 = float32ToInt16Base64(ch, audioCtx.sampleRate, 16000)
            ws.send(JSON.stringify({ type: 'audio', data: b64 }))
          }

          source.connect(processor)
          processor.connect(audioCtx.destination)
        } catch (e) {
          optionsRef.current.onError?.((e as Error).message || 'Could not start microphone audio.')
          stop()
        }
      }
    } catch (e) {
      if (startToken === startTokenRef.current) {
        optionsRef.current.onError?.((e as Error).message || 'Microphone access denied.')
        stop()
      }
    }
  }, [active, clearPlayback, playPcmChunk, stop])

  const sendText = useCallback((text: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN && text.trim()) {
      wsRef.current.send(JSON.stringify({ type: 'text', text: text.trim() }))
    }
  }, [])

  const endTurn = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'end_turn' }))
    }
  }, [])

  return {
    active,
    status,
    inputTranscript,
    outputTranscript,
    start,
    stop,
    sendText,
    endTurn,
  }
}
