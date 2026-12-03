import { useState } from 'react'
import { signInWithEmailAndPassword, sendPasswordResetEmail } from 'firebase/auth'
import { auth } from '../firebase'
import { Btn, TextInput, Field } from '../components/ui'

export function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resetSent, setResetSent] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password)
    } catch (err) {
      setError(
        err.code === 'auth/invalid-credential' ? 'Wrong email or password.' :
        err.code === 'auth/too-many-requests' ? 'Too many tries — wait a minute.' :
        'Sign-in failed. Check your connection.')
    } finally { setBusy(false) }
  }

  const reset = async () => {
    if (!email.trim()) { setError('Enter your email first, then tap reset.'); return }
    try {
      await sendPasswordResetEmail(auth, email.trim())
      setResetSent(true); setError('')
    } catch { setError('Could not send reset email.') }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-6">
      <form onSubmit={submit} className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="text-5xl">💸</div>
          <h1 className="mt-3 text-2xl font-black text-slate-100">Bill Tracker</h1>
          <p className="text-sm text-slate-500">Household bills & financial health</p>
        </div>
        <Field label="Email">
          <TextInput type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password">
          <TextInput type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <p className="mb-3 text-sm font-bold text-red-400">{error}</p>}
        {resetSent && <p className="mb-3 text-sm font-bold text-emerald-400">Reset email sent — check your inbox.</p>}
        <Btn type="submit" className="w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Btn>
        <button type="button" onClick={reset} className="mt-4 w-full text-center text-sm font-bold text-sky-400">
          Forgot password?
        </button>
      </form>
    </div>
  )
}
