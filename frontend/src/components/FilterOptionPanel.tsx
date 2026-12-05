import { useMemo, useState, type ReactNode } from 'react'
import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import CheckBoxIcon from '@mui/icons-material/CheckBox'
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank'
import RadioButtonCheckedIcon from '@mui/icons-material/RadioButtonChecked'
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked'
import { alpha } from '@mui/material/styles'

interface FilterOption {
  value: string
  label: string
  /** Rendered in place of `label` when set — `label` still drives search
   *  matching and accessibility. */
  labelNode?: ReactNode
}

interface FilterOptionPanelProps {
  options: readonly FilterOption[]
  selectedValues: readonly string[]
  onChange: (values: string[]) => void
  searchPlaceholder?: string
  multiple?: boolean
  emptyLabel?: string
}

export default function FilterOptionPanel({
  options,
  selectedValues,
  onChange,
  searchPlaceholder,
  multiple = true,
  emptyLabel = 'No options',
}: FilterOptionPanelProps) {
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLowerCase()
  const optionRole = multiple ? 'menuitemcheckbox' : 'menuitemradio'

  const toggleOption = (optionValue: string, selected: boolean) => {
    if (multiple) {
      onChange(
        selected
          ? selectedValues.filter((value) => value !== optionValue)
          : [...selectedValues, optionValue],
      )
    } else {
      onChange(selected ? [] : [optionValue])
    }
  }

  const filteredOptions = useMemo(
    () =>
      normalizedQuery.length === 0
        ? options
        : options.filter((option) => option.label.toLowerCase().includes(normalizedQuery)),
    [normalizedQuery, options],
  )

  return (
    <Stack spacing={1}>
      {searchPlaceholder ? (
        <TextField
          size="small"
          placeholder={searchPlaceholder}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          inputProps={{ 'aria-label': searchPlaceholder }}
        />
      ) : null}
      <Box sx={{ minWidth: 0 }}>
        {filteredOptions.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {emptyLabel}
          </Typography>
        ) : (
          filteredOptions.map((option) => {
            const selected = selectedValues.includes(option.value)
            return (
              <Box
                key={option.value}
                role={optionRole}
                aria-checked={selected}
                tabIndex={0}
                onClick={() => toggleOption(option.value, selected)}
                onKeyDown={(event) => {
                  if (event.key === ' ' || event.key === 'Enter') {
                    event.preventDefault()
                    toggleOption(option.value, selected)
                    return
                  }

                  const items = Array.from(
                    event.currentTarget.parentElement?.querySelectorAll<HTMLElement>(
                      `[role="${optionRole}"]`,
                    ) ?? [],
                  )
                  const index = items.indexOf(event.currentTarget)
                  if (index === -1) return

                  if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    items[(index + 1) % items.length]?.focus()
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault()
                    items[(index - 1 + items.length) % items.length]?.focus()
                  } else if (event.key === 'Home') {
                    event.preventDefault()
                    items[0]?.focus()
                  } else if (event.key === 'End') {
                    event.preventDefault()
                    items[items.length - 1]?.focus()
                  }
                }}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1,
                  px: 1,
                  py: 0.625,
                  borderRadius: 1,
                  cursor: 'pointer',
                  bgcolor: selected
                    ? (theme) =>
                        theme.palette.mode === 'dark'
                          ? alpha(theme.palette.primary.main, 0.16)
                          : alpha(theme.palette.primary.main, 0.08)
                    : 'transparent',
                  '&:hover': {
                    bgcolor: (theme) =>
                      selected
                        ? theme.palette.mode === 'dark'
                          ? alpha(theme.palette.primary.main, 0.22)
                          : alpha(theme.palette.primary.main, 0.12)
                        : alpha(theme.palette.text.primary, 0.04),
                  },
                }}
              >
                {/*
                 * The check/radio glyph is decorative — the menuitem role and
                 * aria-checked carry the state. A real Checkbox/Radio input
                 * here would nest a focusable unlabeled control inside the
                 * widget (axe label + nested-interactive).
                 */}
                {multiple ? (
                  selected ? (
                    <CheckBoxIcon sx={{ fontSize: 20, color: 'primary.main' }} />
                  ) : (
                    <CheckBoxOutlineBlankIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
                  )
                ) : selected ? (
                  <RadioButtonCheckedIcon sx={{ fontSize: 20, color: 'primary.main' }} />
                ) : (
                  <RadioButtonUncheckedIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
                )}
                <Typography variant="body2">{option.labelNode ?? option.label}</Typography>
              </Box>
            )
          })
        )}
      </Box>
    </Stack>
  )
}
