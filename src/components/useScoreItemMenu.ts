import { useRef, useState } from 'react'
import { ListPlusIcon, PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react'
import type { ScoreCardProps } from './ScoreCard'
import type { MenuItem } from './MenuOverlay'

type ScoreItem = ScoreCardProps['item']

interface ScoreItemMenuActions {
  onRename?: () => void
  onAddToSetlist?: () => void
  onDelete?: () => void
}

export type ScoreItemMenuMode = 'library' | 'remove'

export function useScoreItemMenu(
  item: ScoreItem,
  actions: ScoreItemMenuActions,
  mode: ScoreItemMenuMode = 'library',
) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)

  const closeMenu = () => setIsMenuOpen(false)
  const menuItems: MenuItem[] = mode === 'remove'
    ? [{
      name: 'Remove from setlist',
      danger: true,
      icon: TrashIcon,
      onClick: () => {
        closeMenu()
        actions.onDelete?.()
      },
    }]
    : [
    {
      name: 'Rename',
      icon: PencilSimpleIcon,
      onClick: () => {
        closeMenu()
        actions.onRename?.()
      },
    },
    ...(item.type === 'score'
      ? [{
        name: 'Add to setlist',
        icon: ListPlusIcon,
        onClick: () => {
          closeMenu()
          actions.onAddToSetlist?.()
        },
      }]
      : []),
    {
      name: 'Delete',
      danger: true,
      icon: TrashIcon,
      onClick: () => {
        closeMenu()
        actions.onDelete?.()
      },
    },
    ]

  return {
    isMenuOpen,
    setIsMenuOpen,
    menuButtonRef,
    menuItems,
  }
}
