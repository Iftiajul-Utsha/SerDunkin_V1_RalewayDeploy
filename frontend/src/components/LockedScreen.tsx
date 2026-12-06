import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '../api'
import { useApp } from '../state/AppContext'

export function LockedScreen() {
  const { unlock } = useApp()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [attempts, setAttempts] = useState(0)
  const [lockoutSec, setLockoutSec] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (lockoutSec <= 0) return
    const t = setInterval(() => {
      setLockoutSec((s) => (s <= 1 ? 0 : s - 1))
    }, 1000)
    return () => clearInterval(t)
  }, [lockoutSec])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (lockoutSec > 0 || submitting) return
    setSubmitting(true)
    setError('')
    try {
      const res = await api.login(password)
      if (res.ok) {
        setPassword('')
        setAttempts(0)
        unlock()
      } else if (res.status === 429) {
        setAttempts(res.attempts ?? 5)
        setLockoutSec(res.retryAfter ?? 30)
        setError('Too many wrong passphrases.')
      } else {
        setAttempts((prev) => res.attempts ?? prev + 1)
        setError(res.detail === 'Incorrect password' ? 'Incorrect passphrase. The door remains unimpressed.' : res.detail || 'Incorrect passphrase.')
      }
    } catch {
      setError("Can't reach Sir Dunkin. Check that the server is running.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <header className="app-header">
        <div className="brand-logo">
          <span className="logo-ser">Sir</span>
          <span className="logo-dunkin">Dunkin</span>
        </div>
      </header>
      <main className="stage stage-locked">
        <div className="locked-content">
          <h1 className="hero-heading">Welcome to Sir Dunkin's Playground</h1>
          <p className="hero-subheading">Halt! Entry Restricted</p>
          <form className="glass locked-form" onSubmit={handleSubmit}>
            <label htmlFor="unlock-password">Speak the Words</label>
            <div className="locked-input-row">
              <input
                ref={inputRef}
                id="unlock-password"
                type="password"
                placeholder="Enter passphrase..."
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={lockoutSec > 0 || submitting}
                autoFocus
              />
              <button className="btn-primary" type="submit" disabled={lockoutSec > 0 || submitting}>
                Enter
              </button>
            </div>
          </form>
          {attempts > 0 && (
            <p className="lock-status" role="status">
              {lockoutSec > 0
                ? `Too many tries. Try again in ${lockoutSec}s.`
                : `${5 - attempts} ${5 - attempts === 1 ? 'try' : 'tries'} left before a short lockout.`}
            </p>
          )}
          {error && (
            <p className="lock-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </main>
    </>
  )
}
