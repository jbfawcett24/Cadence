import { useRef, useState } from 'react'
import {
  CopyIcon,
  PencilSimpleIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import type { ScoreCardProps } from './ScoreCard'
import type { MenuItem } from './MenuOverlay'

type ScoreItem = ScoreCardProps['item']

interface ScoreItemMenuActions {
  onRename?: () => void
  onDuplicate?: () => void
  onDelete?: () => void
}

export function useScoreItemMenu(item: ScoreItem, actions: ScoreItemMenuActions) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)

  const closeMenu = () => setIsMenuOpen(false)
  const menuItems: MenuItem[] = [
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
        name: 'Duplicate',
        icon: CopyIcon,
        onClick: () => {
          closeMenu()
          actions.onDuplicate?.()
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
