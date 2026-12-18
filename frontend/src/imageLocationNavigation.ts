import { createContext } from 'react'
import type { Category } from './types'

// The same details field is mounted in standalone, sequence and synchronized viewers.
export const ImageLocationNavigation = createContext<{
  categories: Category[]
  onNavigateCategory: (path: Category[]) => void
  onOpenCollection: (id: number) => void
} | null>(null)
