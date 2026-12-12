import { Fragment, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { css } from '@emotion/react'
import Fuse from 'fuse.js'
import { createFrontendApi } from '../app/frontendApi'
import type { LibraryFolderNode, Score, Setlist } from '../shared/types'
import ScoreCard from './ScoreCard'
import ScoreRow from './ScoreRow'
import DragOverlay from './DragOverlay'
import { theme } from './theme'
import Modal from './Modal'
import Button from './Button'
import FormInput from './FormInput'
import { setTransparentDragImage } from './dragUtils'

const cadence = createFrontendApi()

interface LibraryListProps {
  refreshToken: number
  onLibraryChange: () => void
  onSelectScore: (scoreId: string) => void
  onCurrentFolderChange: (folderId: string | null) => void
  folderPath: LibraryFolderNode[]
  onFolderPathChange: (folderPath: LibraryFolderNode[]) => void
  onMoveScore: (scoreId: string, folderId: string | null) => Promise<void>
  onMoveFolder: (folderId: string, parentId: string | null) => Promise<void>
  onDraggingChange?: (isDragging: boolean) => void
  mode?: 'grid' | 'row'
  searchQuery?: string
}

type DraggedItem =
  | { type: 'score'; id: string; folderId: string | null }
  | { type: 'folder'; id: string; parentId: string | null }

type EditableItem =
  | { type: 'score'; id: string; name: string }
  | { type: 'folder'; id: string; name: string }

export default function LibraryList({
  refreshToken,
  onLibraryChange,
  onSelectScore,
  onCurrentFolderChange,
  folderPath,
  onFolderPathChange,
  onMoveScore,
  onMoveFolder,
  onDraggingChange,
  mode = 'grid',
  searchQuery = '',
}: LibraryListProps) {
  const [scores, setScores] = useState<Score[]>([])
  const [folders, setFolders] = useState<LibraryFolderNode[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [draggedItem, setDraggedItem] = useState<DraggedItem | null>(null)
  const [dragLabel, setDragLabel] = useState('')
  const [dragPosition, setDragPosition] = useState({ x: 0, y: 0 })
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const [isMoving, setIsMoving] = useState(false)
  const [editingItem, setEditingItem] = useState<EditableItem | null>(null)
  const [editName, setEditName] = useState('')
  const [isSavingName, setIsSavingName] = useState(false)
  const [deletingItem, setDeletingItem] = useState<EditableItem | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const folderPathRef = useRef(folderPath)

  useEffect(() => {
    folderPathRef.current = folderPath
  }, [folderPath])

  useEffect(() => {
    let cancelled = false

    async function loadScores() {
      setIsLoading(true)
      setErrorMessage('')

      try {
        const tree = await cadence.services.library.listLibraryTree()
        if (!cancelled) {
          setScores(tree.rootScores)
          setFolders(tree.folders)
          const currentFolderId = folderPathRef.current.at(-1)?.folder.id
          const nextPath = currentFolderId ? findFolderPath(tree.folders, currentFolderId) : []
          onFolderPathChange(nextPath ?? [])
          onCurrentFolderChange(nextPath?.at(-1)?.folder.id ?? null)
        }
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(error instanceof Error ? error.message : 'The library could not be loaded.')
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void loadScores()

    return () => {
      cancelled = true
    }
  }, [onCurrentFolderChange, onFolderPathChange, refreshToken])

  const currentFolder = folderPath.at(-1)
  const displayedScores = currentFolder?.scores ?? scores
  const displayedFolders = currentFolder?.children ?? folders
  const normalizedSearchQuery = searchQuery.trim()
  const hasSearch = normalizedSearchQuery.length > 0

  const filteredScores = hasSearch
    ? new Fuse(displayedScores, {
      threshold: 0.4,
      ignoreLocation: true,
      minMatchCharLength: 1,
      keys: [
        { name: 'title', weight: 0.5 },
        { name: 'instrument', weight: 0.25 },
        { name: 'tags', weight: 0.25 },
      ],
    }).search(normalizedSearchQuery).map(({ item }) => item)
    : displayedScores

  const filteredFolders = hasSearch
    ? new Fuse(displayedFolders, {
      threshold: 0.4,
      ignoreLocation: true,
      minMatchCharLength: 1,
      keys: [{ name: 'folder.name', weight: 1 }],
    }).search(normalizedSearchQuery).map(({ item }) => item)
    : displayedFolders

  function handleDragStart(event: DragEvent<HTMLDivElement>, item: DraggedItem, label: string) {
    if (isMoving) return
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', `${item.type}:${item.id}`)
    setTransparentDragImage(event)
    setDraggedItem(item)
    setDragLabel(label)
    setDragPosition({ x: event.clientX, y: event.clientY })
    onDraggingChange?.(true)
  }

  function handleDragEnd() {
    setDraggedItem(null)
    setDragLabel('')
    setDropTargetId(null)
    onDraggingChange?.(false)
  }

  function canDropInto(folderId: string) {
    if (!draggedItem || draggedItem.id === folderId || isMoving) return false
    if (draggedItem.type === 'score') return draggedItem.folderId !== folderId

    const source = findFolderNode(folders, draggedItem.id)
    return draggedItem.parentId !== folderId && !source?.children.some((child) => containsFolder(child, folderId))
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>, folderId: string) {
    if (!canDropInto(folderId)) {
      if (dropTargetId === folderId) setDropTargetId(null)
      return
    }
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setDropTargetId(folderId)
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>, folderId: string) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    if (dropTargetId === folderId) setDropTargetId(null)
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>, folderId: string) {
    event.preventDefault()
    if (!canDropInto(folderId) || !draggedItem) return

    setIsMoving(true)
    try {
      if (draggedItem.type === 'score') await onMoveScore(draggedItem.id, folderId)
      else await onMoveFolder(draggedItem.id, folderId)
    } finally {
      setIsMoving(false)
      handleDragEnd()
    }
  }

  function beginRename(item: EditableItem) {
    setEditingItem(item)
    setEditName(item.name)
    setErrorMessage('')
  }

  function beginDelete(item: EditableItem) {
    setDeletingItem(item)
    setErrorMessage('')
  }

  function closeRename() {
    if (!isSavingName) {
      setEditingItem(null)
      setEditName('')
    }
  }

  async function handleRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingItem) return

    const name = editName.trim()
    if (!name) {
      setErrorMessage(`${editingItem.type === 'score' ? 'Enter a score title' : 'Enter a folder name'} before saving.`)
      return
    }

    setIsSavingName(true)
    setErrorMessage('')
    try {
      const now = new Date().toISOString()
      if (editingItem.type === 'score') {
        const score = await cadence.services.library.getScore(editingItem.id)
        if (!score) throw new Error('The score could not be found.')
        await cadence.services.library.updateScore({ ...score, title: name, updatedAt: now })
      } else {
        const folder = (await cadence.services.library.listFolders()).find((candidate) => candidate.id === editingItem.id)
        if (!folder) throw new Error('The folder could not be found.')
        await cadence.services.library.updateFolder({ ...folder, name, updatedAt: now })
      }
      setEditingItem(null)
      setEditName('')
      onLibraryChange()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'The item could not be renamed.')
    } finally {
      setIsSavingName(false)
    }
  }

  async function handleDelete() {
    if (!deletingItem) return

    setIsDeleting(true)
    setErrorMessage('')
    try {
      if (deletingItem.type === 'score') await cadence.removeScore(deletingItem.id)
      else await cadence.services.library.removeFolder(deletingItem.id)
      setDeletingItem(null)
      onLibraryChange()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'The item could not be deleted.')
    } finally {
      setIsDeleting(false)
    }
  }

  async function addToSetlist(scoreId: string) {
    try {
      const setlists = await cadence.services.setlists.listSetlists()
      const existing = setlists[0]
      const now = new Date().toISOString()
      const setlist: Setlist = existing ?? {
        id: crypto.randomUUID(),
        name: 'Setlist',
        scoreIds: [],
        createdAt: now,
        updatedAt: now,
      }

      if (setlist.scoreIds.includes(scoreId)) {
        setErrorMessage('That score is already in the setlist.')
        return
      }

      const updated = { ...setlist, scoreIds: [...setlist.scoreIds, scoreId], updatedAt: now }
      if (existing) await cadence.services.setlists.updateSetlist(updated)
      else await cadence.services.setlists.createSetlist(updated)
      setErrorMessage('')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'The score could not be added to the setlist.')
    }
  }

  function itemActions(item: EditableItem) {
    const actions = {
      onRename: () => beginRename(item),
      onDelete: () => beginDelete(item),
    }
    return item.type === 'score'
      ? { ...actions, onAddToSetlist: () => void addToSetlist(item.id) }
      : actions
  }

  function renderFolder(folder: LibraryFolderNode) {
    return (mode === 'grid' ?
      <ScoreCard
        key={folder.folder.id}
        item={{ type: 'folder', folder: folder.folder }
        }
        onClick={() => {
          onFolderPathChange([...folderPath, folder])
          onCurrentFolderChange(folder.folder.id)
        }
        }
        {...itemActions({ type: 'folder', id: folder.folder.id, name: folder.folder.name })}
        draggable
        onDragStart={(event) => handleDragStart(event, {
          type: 'folder',
          id: folder.folder.id,
          parentId: folder.folder.parentId,
        }, folder.folder.name)}
        onDragEnd={handleDragEnd}
        onDragOver={(event) => handleDragOver(event, folder.folder.id)}
        onDragLeave={(event) => handleDragLeave(event, folder.folder.id)}
        onDrop={(event) => void handleDrop(event, folder.folder.id).catch(() => { })}
        isDropTarget={dropTargetId === folder.folder.id}
      />
      : <ScoreRow
        key={folder.folder.id}
        item={{ type: 'folder', folder: folder.folder }}
        onClick={() => {
          onFolderPathChange([...folderPath, folder])
          onCurrentFolderChange(folder.folder.id)
        }}
        {...itemActions({ type: 'folder', id: folder.folder.id, name: folder.folder.name })}
        draggable
        onDragStart={(event) => handleDragStart(event, {
          type: 'folder',
          id: folder.folder.id,
          parentId: folder.folder.parentId,
        }, folder.folder.name)}
        onDragEnd={handleDragEnd}
        onDragOver={(event) => handleDragOver(event, folder.folder.id)}
        onDragLeave={(event) => handleDragLeave(event, folder.folder.id)}
        onDrop={(event) => void handleDrop(event, folder.folder.id).catch(() => { })}
        isDropTarget={dropTargetId === folder.folder.id}
      />
    )
  }

  function renderScore(score: Score) {
    return (mode === 'grid' ?
      <ScoreCard
        key={score.id}
        item={{ type: 'score', score }}
        onClick={() => onSelectScore(score.id)}
        {...itemActions({ type: 'score', id: score.id, name: score.title })}
        draggable
        onDragStart={(event) => handleDragStart(event, {
          type: 'score',
          id: score.id,
          folderId: score.folderId,
        }, score.title)}
        onDragEnd={handleDragEnd}
      />
      : <ScoreRow
        key={score.id}
        item={{ type: 'score', score }}
        onClick={() => onSelectScore(score.id)}
        {...itemActions({ type: 'score', id: score.id, name: score.title })}
        draggable
        onDragStart={(event) => handleDragStart(event, {
          type: 'score',
          id: score.id,
          folderId: score.folderId,
        }, score.title)}
        onDragEnd={handleDragEnd}
      />
    )
  }

  return (
    <>
      <Modal
        open={editingItem !== null}
        title={`Rename ${editingItem?.type === 'score' ? 'score' : 'folder'}`}
        onClose={closeRename}
        actions={
          <>
            <Button variant="danger" disabled={isSavingName} onClick={closeRename}>Cancel</Button>
            <Button form="rename-library-item-form" type="submit" loading={isSavingName}>
              {isSavingName ? 'Saving...' : 'Save'}
            </Button>
          </>
        }
      >
        <form id="rename-library-item-form" onSubmit={handleRename}>
          <FormInput
            label={editingItem?.type === 'score' ? 'Score title' : 'Folder name'}
            value={editName}
            onChange={(event) => setEditName(event.target.value)}
            autoFocus
            fullWidth
          />
        </form>
      </Modal>
      <Modal
        open={deletingItem !== null}
        title={`Delete ${deletingItem?.type === 'score' ? 'score' : 'folder'}?`}
        onClose={() => { if (!isDeleting) setDeletingItem(null) }}
        actions={
          <>
            <Button variant="danger" loading={isDeleting} onClick={() => void handleDelete()}>
              {isDeleting ? 'Deleting...' : 'Delete'}
            </Button>
            <Button variant="primary" disabled={isDeleting} onClick={() => setDeletingItem(null)}>Cancel</Button>
          </>
        }
      >
        <p
          css={css`
            color: ${theme.colors.secondary};
          `}
        >
          Delete “{deletingItem?.name}”? {deletingItem?.type === 'score'
            ? 'This removes the score from your library and deletes its managed file.'
            : 'Folders must be empty before they can be deleted.'}
        </p>
      </Modal>
      {draggedItem && dragLabel && (
        <DragOverlay
          label={dragLabel}
          initialPosition={dragPosition}
        />
      )}
      <div
        css={css`
          padding-top: ${mode === 'grid' ? "" : theme.spacing.large};
        `}
      >
        {isLoading && <p>Loading library...</p>}
        {errorMessage && <p role="alert">{errorMessage}</p>}
        {!isLoading && !errorMessage && filteredScores.length === 0 && filteredFolders.length === 0 && (
          <div css={css`
          display:flex;
          min-height: 12rem;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: ${theme.spacing.small};
          color: ${theme.colors.textMuted};
          text-align: center;

          svg {
            color: ${theme.colors.secondary};
          }

          p {
            margin: ${theme.spacing.small} 0 0;
          color: ${theme.colors.secondaryHover};
          font-size: 1.125rem;
          font-weight: 700;
          }

          span {
            max - width: 28rem;
          font-size: 0.9375rem;
          }
          `}
            role="status"
          >
            <p>{hasSearch
              ? 'No matching library items.'
              : folderPath.length > 0 ? 'This folder is empty.' : 'Your library is empty.'}</p>
            <span>
              {hasSearch
                ? 'Try a different name, instrument, or tag.'
                : folderPath.length > 0
                ? 'Add a score or create a folder to get started.'
                : 'Import a score or create a folder to get started.'}
            </span>
          </div>
        )
        }
        {
          !isLoading && !errorMessage && (
            <div css={mode === 'grid' ? gridItemsStyles : rowItemsStyles}>
              {filteredFolders.map((folder, index) => (
                <Fragment key={folder.folder.id}>
                  {renderFolder(folder)}
                  {mode === 'row' && (index < filteredFolders.length - 1 || filteredScores.length > 0) && (
                    <div aria-hidden="true" css={rowDividerStyles} />
                  )}
                </Fragment>
              ))}
              {filteredScores.map((score, index) => (
                <Fragment key={score.id}>
                  {renderScore(score)}
                  {mode === 'row' && index < filteredScores.length - 1 && (
                    <div aria-hidden="true" css={rowDividerStyles} />
                  )}
                </Fragment>
              ))}
            </div>
          )
        }
      </div>
    </>
  )
}

function findFolderNode(nodes: LibraryFolderNode[], folderId: string): LibraryFolderNode | undefined {
  for (const node of nodes) {
    if (node.folder.id === folderId) return node
    const match = findFolderNode(node.children, folderId)
    if (match) return match
  }
  return undefined
}

function containsFolder(node: LibraryFolderNode, folderId: string): boolean {
  return node.folder.id === folderId || node.children.some((child) => containsFolder(child, folderId))
}

function findFolderPath(nodes: LibraryFolderNode[], folderId: string): LibraryFolderNode[] | undefined {
  for (const node of nodes) {
    if (node.folder.id === folderId) return [node]
    const childPath = findFolderPath(node.children, folderId)
    if (childPath) return [node, ...childPath]
  }
  return undefined
}

const gridItemsStyles = css`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: ${theme.spacing.xl};
  padding: ${theme.spacing.xl} ${theme.spacing.xl} 0;
`

const rowItemsStyles = css`
  display: flex;
  width: 100%;
  flex-direction: column;
  background-color: ${theme.colors.surface};
  padding: 0;
`

const rowDividerStyles = css`
  width: 100%;
  height: 1px;
  background: ${theme.colors.divider};
`
