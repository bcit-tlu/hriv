import { useRef, useState } from 'react'
import UploadIcon from '@mui/icons-material/Upload'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Radio from '@mui/material/Radio'
import Typography from '@mui/material/Typography'
import { useCoverSrc } from '../useCoverSrc'
import RenewingThumbnail from './RenewingThumbnail'

interface CustomCoverFieldProps {
  canUpload: boolean
  current?: string | null
  /** Category pickers use the cached Browse tree. Collection pickers
   * fetch a fresh detail record on open. */
  renewal?: {
    id: number
    renewThumb: (id: number) => Promise<{ id: number; thumb: string | null }>
  }
  selected: boolean
  onSelect: (upload?: string) => void
  onReading: (reading: boolean) => void
}

const formats = ['image/jpeg', 'image/png', 'image/webp']
const previewSx = { width: 100, height: 60, objectFit: 'cover', borderRadius: 1 }

export default function CustomCoverField({
  canUpload,
  current,
  renewal,
  selected,
  onSelect,
  onReading,
}: CustomCoverFieldProps) {
  const input = useRef<HTMLInputElement>(null)
  const [upload, setUpload] = useState<string>()
  const [error, setError] = useState('')
  const preview = upload ?? current
  const previewSrc = useCoverSrc(upload ?? (renewal ? null : current))
  if (!canUpload && !preview) return null

  const read = (file: File) => {
    if (!formats.includes(file.type) || file.size > 5 * 1024 * 1024 || !file.size) {
      setError('Choose a JPEG, PNG or WebP file up to 5 MB.')
      return
    }
    setError('')
    onReading(true)
    const reader = new FileReader()
    reader.onloadend = () => {
      onReading(false)
      if (typeof reader.result !== 'string') {
        setError('Could not read that file. Choose another image.')
        return
      }
      setUpload(reader.result)
      onSelect(reader.result)
    }
    reader.readAsDataURL(file)
  }

  return (
    <Box sx={{ mb: 2, textAlign: 'center' }}>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 1,
        }}
      >
        {preview && (
          <Box
            component="label"
            sx={{ display: 'flex', alignItems: 'center', gap: 1, cursor: 'pointer' }}
          >
            <Radio
              size="small"
              checked={selected}
              onChange={() => onSelect(upload)}
              inputProps={{ 'aria-label': 'Use custom cover' }}
            />
            {renewal && !upload ? (
              <RenewingThumbnail
                image={{ id: renewal.id, thumb: preview }}
                renewThumb={renewal.renewThumb}
                alt="Custom cover preview"
                sx={previewSx}
              />
            ) : (
              <Box component="img" src={previewSrc} alt="Custom cover preview" sx={previewSx} />
            )}
            <Typography variant="body2">{upload ? 'New cover' : 'Custom cover'}</Typography>
          </Box>
        )}
        {canUpload && (
          <>
            <input
              hidden
              ref={input}
              type="file"
              accept={formats.join(',')}
              aria-label="Custom cover file"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) read(file)
              }}
            />
            <Button
              variant="outlined"
              size="small"
              startIcon={<UploadIcon />}
              onClick={() => input.current?.click()}
            >
              {preview ? 'Replace cover' : 'Upload cover'}
            </Button>
          </>
        )}
      </Box>
      {canUpload && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          JPEG, PNG or WebP up to 5 MB. Used only on the tile, not added to the image library.
        </Typography>
      )}
      {error && (
        <Typography role="alert" variant="body2" color="error">
          {error}
        </Typography>
      )}
    </Box>
  )
}
