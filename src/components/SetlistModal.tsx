import { Fragment, useEffect, useMemo, useState } from 'react'
import type { DragEvent } from 'react'
import { css } from '@emotion/react'
import Fuse from 'fuse.js'
import { CaretDownIcon, CaretUpIcon, ListPlusIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import { createFrontendApi } from '../app/frontendApi'
import type { LibraryFolderNode, Score, Setlist } from '../shared/types'
import Modal from './Modal'
import Button from './Button'
import ScoreRow from './ScoreRow'
import { theme } from './theme'
import { setTransparentDragImage } from './dragUtils'

const cadence = createFrontendApi()

interface SetlistModalProps {
  open: boolean
  onClose: () => void
  onOpenSetlist: (scoreIds: string[]) => void
}

export default function SetlistModal({ open, onClose, onOpenSetlist }: SetlistModalProps) {
  const [setlist, setSetlist] = useState<Setlist>()
  const [scores, setScores] = useState<Score[]>([])
  const [query, setQuery] = useState('')
  const [isAdding, setIsAdding] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [draggedScoreId, setDraggedScoreId] = useState<string>()
  const [dropTargetKey, setDropTargetKey] = useState<string>()

  useEffect(() => {
    if (!open) return
    let cancelled = false

    async function load() {
      try {
        const [savedSetlists, tree] = await Promise.all([
          cadence.services.setlists.listSetlists(),
          cadence.services.library.listLibraryTree(),
        ])
        if (cancelled) return

        const allScores = [...tree.rootScores, ...flattenScores(tree.folders)]
        setScores(allScores)
        const existing = savedSetlists[0]
        if (existing) {
          setSetlist(existing)
        } else {
          const now = new Date().toISOString()
          const created: Setlist = {
            id: crypto.randomUUID(),
            name: 'Setlist',
            scoreIds: [],
            createdAt: now,
            updatedAt: now,
          }
          await cadence.services.setlists.createSetlist(created)
          if (!cancelled) setSetlist(created)
        }
        setErrorMessage('')
      } catch (error) {
        if (!cancelled) setErrorMessage(error instanceof Error ? error.message : 'The setlist could not be loaded.')
      }
    }

    void load()
    return () => { cancelled = true }
  }, [open])

  const setlistScores = useMemo(() => {
    if (!setlist) return []
    const byId = new Map(scores.map((score) => [score.id, score]))
    return setlist.scoreIds.flatMap((id) => {
      const score = byId.get(id)
      return score ? [score] : []
    })
  }, [scores, setlist])

  const searchResults = useMemo(() => {
    const available = scores.filter((score) => !setlist?.scoreIds.includes(score.id))
    if (!query.trim()) return available
    return new Fuse(available, {
      threshold: 0.4,
      ignoreLocation: true,
      keys: [
        { name: 'title', weight: 0.6 },
        { name: 'instrument', weight: 0.2 },
        { name: 'tags', weight: 0.2 },
      ],
    }).search(query).map(({ item }) => item)
  }, [query, scores, setlist])

  async function updateScoreIds(scoreIds: string[]) {
    if (!setlist) return
    const updated = { ...setlist, scoreIds, updatedAt: new Date().toISOString() }
    try {
      await cadence.services.setlists.updateSetlist(updated)
      setSetlist(updated)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'The setlist could not be updated.')
    }
  }

  function handleDragStart(event: DragEvent<HTMLDivElement>, scoreId: string) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', scoreId)
    setTransparentDragImage(event)
    setDraggedScoreId(scoreId)
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>, dividerKey: string) {
    if (!draggedScoreId) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setDropTargetKey(dividerKey)
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>, targetScoreId?: string) {
    event.preventDefault()
    const sourceId = draggedScoreId ?? event.dataTransfer.getData('text/plain')
    if (!setlist || !sourceId || sourceId === targetScoreId) return

    const reordered = [...setlist.scoreIds]
    const sourceIndex = reordered.indexOf(sourceId)
    if (sourceIndex < 0) return

    reordered.splice(sourceIndex, 1)
    if (targetScoreId) {
      const targetIndex = reordered.indexOf(targetScoreId)
      if (targetIndex < 0) return
      reordered.splice(targetIndex, 0, sourceId)
    } else {
      reordered.push(sourceId)
    }
    try {
      await updateScoreIds(reordered)
    } finally {
      setDraggedScoreId(undefined)
      setDropTargetKey(undefined)
    }
  }

  return (
    <Modal
      open={open}
      title={setlist?.name ?? 'Setlist'}
      onClose={onClose}
      actions={
        <Button
          disabled={!setlist || setlist.scoreIds.length === 0}
          onClick={() => setlist && onOpenSetlist(setlist.scoreIds)}
        >
          Open setlist
        </Button>
      }
    >
      {errorMessage && <p role="alert" css={errorStyles}>{errorMessage}</p>}
      <div css={listStyles}>
        {setlistScores.length === 0 && <p css={emptyStyles}>No pieces in the setlist yet.</p>}
        {setlistScores[0] && (
          <div
            aria-hidden="true"
            css={[rowDividerStyles, dropTargetKey === 'before-first' && activeRowDividerStyles]}
            onDragOver={(event) => handleDragOver(event, 'before-first')}
            onDragLeave={() => {
              if (dropTargetKey === 'before-first') setDropTargetKey(undefined)
            }}
            onDrop={(event) => void handleDrop(event, setlistScores[0]?.id)}
          />
        )}
        {setlistScores.map((score, index) => (
          <Fragment key={score.id}>
            <ScoreRow
              item={{ type: 'score', score }}
              onClick={() => undefined}
              draggable
              onDragStart={(event) => handleDragStart(event, score.id)}
              onDragEnd={() => {
                setDraggedScoreId(undefined)
                setDropTargetKey(undefined)
              }}
              showMenu
              menuMode="remove"
              menuFixed
              onDelete={() => void updateScoreIds(setlist?.scoreIds.filter((id) => id !== score.id) ?? [])}
            />
            {(() => {
              const dividerKey = `after-${score.id}`
              const nextScore = setlistScores[index + 1]
              return (
                <div
                  aria-hidden="true"
                  css={[rowDividerStyles, dropTargetKey === dividerKey && activeRowDividerStyles]}
                  onDragOver={(event) => handleDragOver(event, dividerKey)}
                  onDragLeave={() => {
                    if (dropTargetKey === dividerKey) setDropTargetKey(undefined)
                  }}
                  onDrop={(event) => void handleDrop(event, nextScore?.id)}
                />
              )
            })()}
          </Fragment>
        ))}
        <button
          type="button"
          css={addPieceRowStyles}
          aria-expanded={isAdding}
          onClick={() => {
            setIsAdding((adding) => !adding)
            setQuery('')
          }}
        >
          <ListPlusIcon aria-hidden="true" />
          <span>Add a piece</span>
          {isAdding ? <CaretUpIcon aria-hidden="true" css={addPieceArrowStyles} /> : <CaretDownIcon aria-hidden="true" css={addPieceArrowStyles} />}
        </button>
      </div>

      {isAdding && (
        <div css={searchPanelStyles}>
          <label css={searchLabelStyles}>
            <MagnifyingGlassIcon aria-hidden="true" />
            <input
              autoFocus
              type="search"
              aria-label="Search scores to add"
              placeholder="Search all folders"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div css={resultsStyles}>
            {searchResults.map((score) => (
              <ScoreRow
                key={score.id}
                item={{ type: 'score', score }}
                onClick={() => {
                  void updateScoreIds([...(setlist?.scoreIds ?? []), score.id])
                  setQuery('')
                }}
                showMenu={false}
              />
            ))}
            {searchResults.length === 0 && <p css={emptyStyles}>No matching scores.</p>}
          </div>
        </div>
      )}
    </Modal>
  )
}

function flattenScores(nodes: LibraryFolderNode[]): Score[] {
  return nodes.flatMap((node) => [...node.scores, ...flattenScores(node.children)])
}

const listStyles = css`
  display: flex;
  flex-direction: column;
  width: 100%;
  background: ${theme.colors.surface};
  margin-bottom: ${theme.spacing.large};
`

const searchPanelStyles = css`
  display: flex;
  flex-direction: column;
  gap: ${theme.spacing.small};
  margin-top: ${theme.spacing.large};
`

const addPieceRowStyles = css`
  display: flex;
  width: 100%;
  min-height: 64px;
  align-items: center;
  align-self: center;
  gap: ${theme.spacing.medium};
  padding: ${theme.spacing.small} ${theme.spacing.medium};
  border: 0;
  border-radius: ${theme.radii.medium};
  color: ${theme.colors.primary};
  background: ${theme.colors.surface};
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 150ms ease, box-shadow 150ms ease, transform 150ms ease;

  &:hover {
    background: ${theme.colors.surfaceSubtle};
    box-shadow: ${theme.shadows.raised};
    transform: translateY(-5px);
  }

  &:active {
    background: ${theme.colors.surfacePressed};
    box-shadow: ${theme.shadows.pressed};
    transform: translateY(0);
  }

  &:focus-visible {
    outline: 3px solid ${theme.colors.focus};
    outline-offset: 3px;
  }

  svg {
    width: 36px;
    height: 36px;
  }
`

const rowDividerStyles = css`
  position: relative;
  width: 100%;
  height: 1px;
  margin: -16px 0;
  padding: 16px 0;
  background: transparent;
  z-index: 1;

  &::after {
    position: absolute;
    top: 50%;
    right: 0;
    left: 0;
    height: 1px;
    background: ${theme.colors.divider};
    content: '';
    transform: translateY(-50%);
  }
`

const activeRowDividerStyles = css`
  &::after {
    height: 2px;
    background: ${theme.colors.focus};
  }
`

const addPieceArrowStyles = css`
  width: 20px !important;
  height: 20px !important;
  margin-left: auto;
`

const resultsStyles = css`
  display: flex;
  max-height: 16rem;
  flex-direction: column;
  gap: ${theme.spacing.xs};
  overflow-y: auto;
`

const searchLabelStyles = css`
  display: flex;
  align-items: center;
  gap: ${theme.spacing.small};
  padding: ${theme.spacing.small} ${theme.spacing.medium};
  border-radius: ${theme.radii.round};
  background: ${theme.colors.surfaceRaised};
  box-shadow: ${theme.shadows.pressed};

  input {
    width: 100%;
    border: 0;
    outline: 0;
    color: ${theme.colors.textPrimary};
    background: transparent;
    font: inherit;
  }
`

const emptyStyles = css`
  margin: ${theme.spacing.small} 0;
  color: ${theme.colors.textMuted};
  text-align: center;
`

const errorStyles = css`
  color: ${theme.colors.danger};
`
