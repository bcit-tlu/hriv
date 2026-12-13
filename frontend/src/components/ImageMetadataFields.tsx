import TextField from '@mui/material/TextField'
import { MAX_NOTE_LENGTH } from '../constants'
import InstructorNoteField from './InstructorNoteField'

export interface ImageMetadataValues {
  copyright: string
  description: string
  instructorNote: string
  active: boolean
}

interface ImageMetadataFieldsProps {
  values: ImageMetadataValues
  onChange: (values: ImageMetadataValues) => void
  /** Optional id prefix to avoid duplicate DOM ids when multiple instances exist. */
  idPrefix?: string
  copyrightPlaceholder?: string
  descriptionPlaceholder?: string
}

export default function ImageMetadataFields({
  values,
  onChange,
  idPrefix,
  copyrightPlaceholder = 'e.g. 2026 BCIT',
  descriptionPlaceholder = 'Image description',
}: ImageMetadataFieldsProps) {
  const copyrightId = idPrefix ? `${idPrefix}-copyright` : undefined
  const descriptionId = idPrefix ? `${idPrefix}-description` : undefined
  const instructorNoteId = idPrefix ? `${idPrefix}-instructor-note` : undefined

  // Field order is Description, Copyright, Instructor note (#2102
  // follow-up); visibility no longer renders here — it rides the hosting
  // dialog's header Hide/Show button (#2028 convention).
  return (
    <>
      <TextField
        id={descriptionId}
        label="Description"
        fullWidth
        variant="outlined"
        value={values.description}
        onChange={(e) => onChange({ ...values, description: e.target.value })}
        placeholder={descriptionPlaceholder}
        multiline
        minRows={3}
        maxRows={10}
        slotProps={{ htmlInput: { maxLength: MAX_NOTE_LENGTH } }}
        helperText={`${values.description.length}/${MAX_NOTE_LENGTH}`}
      />
      <TextField
        id={copyrightId}
        label="Copyright"
        fullWidth
        variant="outlined"
        value={values.copyright}
        onChange={(e) => onChange({ ...values, copyright: e.target.value })}
        placeholder={copyrightPlaceholder}
      />
      <InstructorNoteField
        id={instructorNoteId}
        value={values.instructorNote}
        onChange={(instructorNote) => onChange({ ...values, instructorNote })}
      />
    </>
  )
}
