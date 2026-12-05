import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import { ApiError, mintPasswordSetupLink, userMessage } from '../api'
import UserName from './UserName'

const pendingMints = new Map<number, Promise<void>>()

export default function PasswordSetupLinkDialog({
  user,
  onClose,
}: {
  user: { id: number; name: string; active: boolean; role?: string }
  onClose: () => void
}) {
  const [busy, setBusy] = useState(user.active)
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!user.active) return
    let cancelled = false
    const mint = async () => {
      while (pendingMints.has(user.id)) {
        await pendingMints.get(user.id)
        if (cancelled) return
      }
      const request = mintPasswordSetupLink(user.id)
      const settled = request.then(
        () => {},
        () => {},
      )
      pendingMints.set(user.id, settled)
      try {
        const data = await request
        if (cancelled) return
        setLink({
          url: `${window.location.origin}/#password_setup=${encodeURIComponent(data.setup_token)}`,
          expiresAt: data.expires_at,
        })
      } catch (err: unknown) {
        if (cancelled) return
        setError(
          err instanceof ApiError && err.detail === 'oidc_linked'
            ? 'Managed by the identity provider'
            : err instanceof ApiError && err.detail === 'account_inactive'
              ? 'Activate this account before creating a setup link.'
              : userMessage(err, 'Could not create a setup link. Try again from Edit Person.'),
        )
      } finally {
        if (pendingMints.get(user.id) === settled) pendingMints.delete(user.id)
        if (!cancelled) setBusy(false)
      }
    }
    void mint()
    return () => {
      cancelled = true
    }
  }, [user.id, user.active])

  const copy = async () => {
    if (!link) return
    setError(null)
    const fallback = () => {
      const input = document.createElement('input')
      input.value = link.url
      document.body.appendChild(input)
      try {
        input.select()
        if (!document.execCommand('copy')) throw new Error('Copy unavailable')
      } finally {
        input.remove()
      }
    }
    try {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(link.url)
        } catch {
          fallback()
        }
      } else fallback()
      setCopied(true)
    } catch {
      setError('Could not copy the link. Select the URL and copy it manually.')
    }
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="setup-link-title">
      <DialogTitle id="setup-link-title">Password-setup link</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
        <Typography>
          Create a password-setup link for <UserName name={user.name} role={user.role} />.
        </Typography>
        <Alert severity="warning">Single-use link. Share it privately.</Alert>
        {!user.active && (
          <Alert severity="info">Activate this account before creating a setup link.</Alert>
        )}
        {error && <Alert severity="error">{error}</Alert>}
        {busy && <CircularProgress size={24} aria-label="Creating setup link" />}
        {link && (
          <>
            <TextField
              label="Setup URL"
              value={link.url}
              fullWidth
              multiline
              slotProps={{ input: { readOnly: true } }}
            />
            <Typography variant="body2" color="text.secondary">
              Expires: {new Date(link.expiresAt).toLocaleString()}
            </Typography>
            {copied && <Alert severity="success">Link copied to clipboard.</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onClose}>
          Close
        </Button>
        {link && (
          <Button
            size="small"
            variant="contained"
            startIcon={<ContentCopyIcon />}
            onClick={() => void copy()}
          >
            Copy link
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
