import { useCallback, useEffect, useRef, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { createFrontendApi } from '../app/frontendApi'
import type { AnnotationDocument, Point, Score, Stroke } from '../shared/types'
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api'
import '../App.css'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay'
import PageHeader from './PageHeader'
import IconButton from './IconButton'
import {
  ArrowBendUpLeftIcon,
  EraserIcon,
  HighlighterIcon,
  HandIcon,
  PencilSimpleIcon,
} from '@phosphor-icons/react'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

const cadence = createFrontendApi()

interface ScoreReaderProps {
  scoreIds: string[]
  onBack: () => void
}

type PointerKind = 'stylus' | 'touch' | 'mouse' | 'unknown'
type ReaderInputMode = 'pen' | 'highlighter' | 'touch' | 'eraser'
type PrefetchedMusicXml = {
  score: Score
  fileUrl: string
  pages: SVGSVGElement[]
}

export default function ScoreReader({ scoreIds, onBack }: ScoreReaderProps) {
  const [scoreIndex, setScoreIndex] = useState(0)
  const scoreId = scoreIds[scoreIndex] ?? scoreIds[0] ?? ''
  const [score, setScore] = useState<Score>()
  const [fileUrl, setFileUrl] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [isRenderingMusicXml, setIsRenderingMusicXml] = useState(false)
  const [inputMode, setInputMode] = useState<ReaderInputMode>('touch')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageCount, setPageCount] = useState(0)
  const [annotationsReady, setAnnotationsReady] = useState(false)
  const [viewportRevision, setViewportRevision] = useState(0)
  const [zoomLevel, setZoomLevel] = useState(1)
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 })
  const [isHeaderVisible, setIsHeaderVisible] = useState(true)
  const inputModeRef = useRef<ReaderInputMode>('touch')
  const pagesContainerRef = useRef<HTMLDivElement>(null)
  const musicXmlStagingRef = useRef<HTMLDivElement>(null)
  const musicXmlPrefetchStagingRef = useRef<HTMLDivElement>(null)
  const navigationStartRef = useRef<{ x: number; y: number } | undefined>(undefined)
  const pdfRef = useRef<PDFDocumentProxy | null>(null)
  const musicXmlRef = useRef<OpenSheetMusicDisplay | null>(null)
  const musicXmlPagesRef = useRef<SVGSVGElement[]>([])
  const musicXmlPrefetchCacheRef = useRef(new Map<string, PrefetchedMusicXml>())
  const annotationsRef = useRef<AnnotationDocument | null>(null)
  const renderedPagesRef = useRef(new Map<number, HTMLCanvasElement>())
  const renderingPagesRef = useRef(new Map<number, Promise<HTMLCanvasElement>>())
  const renderGenerationRef = useRef(0)
  const zoomRef = useRef(1)
  const panRef = useRef({ x: 0, y: 0 })
  const activePageContentRef = useRef<HTMLDivElement | null>(null)
  const touchPointsRef = useRef(new Map<number, { x: number; y: number }>())
  const pinchStartRef = useRef<{
    distance: number
    zoom: number
    pan: { x: number; y: number }
    midpoint: { x: number; y: number }
  } | null>(null)
  const panStartRef = useRef<{ x: number; y: number; pan: { x: number; y: number } } | null>(null)
  const wasPinchingRef = useRef(false)
  const wasPanningRef = useRef(false)
  // Tauri/WebView can report a stylus as `mouse`. Classify each pointer once
  // at pointerdown and use that same classification until it is released.
  const pointerKindsRef = useRef(new Map<number, PointerKind>())
  const headerHideTimerRef = useRef<number | undefined>(undefined)

  function scheduleHeaderHide() {
    if (headerHideTimerRef.current !== undefined) {
      window.clearTimeout(headerHideTimerRef.current)
    }
    headerHideTimerRef.current = window.setTimeout(() => {
      setIsHeaderVisible(false)
      headerHideTimerRef.current = undefined
    }, 2000)
  }

  function showHeader() {
    setIsHeaderVisible(true)
    scheduleHeaderHide()
  }

  useEffect(() => {
    scheduleHeaderHide()
    return () => {
      if (headerHideTimerRef.current !== undefined) {
        window.clearTimeout(headerHideTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function loadScore() {
      try {
        const cached = musicXmlPrefetchCacheRef.current.get(scoreId)
        const opened = cached
          ? { score: cached.score, filePath: cached.fileUrl }
          : await cadence.openScore(scoreId)
        if (!cancelled) {
          setScore(opened.score)
          setFileUrl(cached?.fileUrl ?? convertFileSrc(opened.filePath))
          setCurrentPage(1)
          setPageCount(0)
          setAnnotationsReady(false)
          setZoomLevel(1)
          panRef.current = { x: 0, y: 0 }
          setPanOffset({ x: 0, y: 0 })
        }
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(error instanceof Error ? error.message : 'The score could not be opened.')
        }
      }
    }

    void loadScore()

    return () => {
      cancelled = true
    }
  }, [scoreId])

  useEffect(() => {
    zoomRef.current = zoomLevel
    if (activePageContentRef.current) {
      activePageContentRef.current.style.transform =
        `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoomLevel})`
    }
  }, [panOffset, zoomLevel])

  useEffect(() => {
    if (!fileUrl || score?.id !== scoreId || score.format !== 'musicxml' || !musicXmlStagingRef.current) return

    let cancelled = false
    const staging = musicXmlStagingRef.current
    const prefetched = musicXmlPrefetchCacheRef.current.get(scoreId)
    const osmd = prefetched ? null : new OpenSheetMusicDisplay(staging, {
        backend: 'svg',
        autoResize: false,
        pageFormat: 'A4_P',
        pageBackgroundColor: '#ffffff',
      })
    musicXmlRef.current = osmd
    musicXmlPagesRef.current = []
    setErrorMessage('')
    setIsRenderingMusicXml(true)
    setAnnotationsReady(false)
    setPageCount(0)

    async function loadMusicXml() {
      try {
        if (prefetched) {
          const annotations = await cadence.services.annotations.load(scoreId)
          if (cancelled) return
          musicXmlPagesRef.current = prefetched.pages
          annotationsRef.current = annotations
          setPageCount(prefetched.pages.length)
          setAnnotationsReady(true)
          setIsRenderingMusicXml(false)
          return
        }

        const response = await fetch(fileUrl)
        if (!response.ok) throw new Error(`Could not load MusicXML file (${response.status}).`)
        await osmd?.load(await response.blob())
        if (cancelled) return

        osmd?.render()
        const renderedPages = [...staging.querySelectorAll('svg')]
          .filter((svg) => !svg.parentElement?.closest('svg'))
          .map((svg) => svg.cloneNode(true) as SVGSVGElement)
        if (renderedPages.length === 0) throw new Error('The MusicXML file did not produce any pages.')

        const annotations = await cadence.services.annotations.load(scoreId)
        if (cancelled) return
        musicXmlPagesRef.current = renderedPages
        annotationsRef.current = annotations
        setPageCount(renderedPages.length)
        setAnnotationsReady(true)
        setIsRenderingMusicXml(false)
      } catch (error) {
        if (!cancelled) {
          setIsRenderingMusicXml(false)
          setErrorMessage(error instanceof Error ? error.message : 'The MusicXML file could not be rendered.')
        }
      }
    }

    void loadMusicXml()

    return () => {
      cancelled = true
      musicXmlPagesRef.current = []
      annotationsRef.current = null
      musicXmlRef.current = null
      osmd?.destroy()
      staging.replaceChildren()
      setIsRenderingMusicXml(false)
    }
  }, [fileUrl, score?.format, scoreId])

  useEffect(() => {
    const nextScoreId = scoreIds[scoreIndex + 1]
    const staging = musicXmlPrefetchStagingRef.current
    if (!nextScoreId || musicXmlPrefetchCacheRef.current.has(nextScoreId) || !staging) return
    const stagingElement = staging

    let cancelled = false
    let osmd: OpenSheetMusicDisplay | undefined

    async function prefetchNextMusicXml() {
      try {
        const opened = await cadence.openScore(nextScoreId)
        if (opened.score.format !== 'musicxml' || cancelled) return

        stagingElement.replaceChildren()
        osmd = new OpenSheetMusicDisplay(stagingElement, {
          backend: 'svg',
          autoResize: false,
          pageFormat: 'A4_P',
          pageBackgroundColor: '#ffffff',
        })
        const response = await fetch(convertFileSrc(opened.filePath))
        if (!response.ok) throw new Error(`Could not load MusicXML file (${response.status}).`)
        await osmd.load(await response.blob())
        if (cancelled) return

        osmd.render()
        const pages = [...stagingElement.querySelectorAll('svg')]
          .filter((svg) => !svg.parentElement?.closest('svg'))
          .map((svg) => svg.cloneNode(true) as SVGSVGElement)
        if (pages.length === 0) return

        musicXmlPrefetchCacheRef.current.set(nextScoreId, {
          score: opened.score,
          fileUrl: convertFileSrc(opened.filePath),
          pages,
        })
      } catch {
        // Prefetching is an optimization; normal reader loading handles errors.
      } finally {
        osmd?.destroy()
        osmd = undefined
        stagingElement.replaceChildren()
      }
    }

    void prefetchNextMusicXml()
    return () => {
      cancelled = true
      osmd?.destroy()
      stagingElement.replaceChildren()
    }
  }, [scoreIndex, scoreIds])

  useEffect(() => {
    if (!fileUrl || score?.id !== scoreId || score.format !== 'pdf') return

    let cancelled = false
    const renderedPages = renderedPagesRef.current
    const renderingPages = renderingPagesRef.current
    const loadingTask = pdfjsLib.getDocument(fileUrl)
    pdfRef.current = null
    annotationsRef.current = null
    renderedPagesRef.current.clear()
    renderingPagesRef.current.clear()

    async function loadPdf() {
      try {
        const pdf = await loadingTask.promise
        const annotations = await cadence.services.annotations.load(scoreId)
        if (cancelled) return
        pdfRef.current = pdf
        annotationsRef.current = annotations
        setPageCount(pdf.numPages)
        setAnnotationsReady(true)
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(error instanceof Error ? error.message : 'The PDF could not be opened.')
        }
      }
    }

    void loadPdf()

    return () => {
      cancelled = true
      pdfRef.current = null
      annotationsRef.current = null
      renderedPages.clear()
      renderingPages.clear()
      void loadingTask.destroy()
    }
  }, [fileUrl, score?.format, scoreId])

  useEffect(() => {
    if (!annotationsReady || score?.format !== 'musicxml' || !pagesContainerRef.current) return

    const sourceSvg = musicXmlPagesRef.current[currentPage - 1]
    const annotations = annotationsRef.current
    if (!sourceSvg || !annotations) return

    const pagesContainer = pagesContainerRef.current
    try {
      pagesContainer.replaceChildren()

      const pageContainer = document.createElement('div')
      const pageContent = document.createElement('div')
      const scoreSvg = sourceSvg.cloneNode(true) as SVGSVGElement
      const highlighterCanvas = document.createElement('canvas')
      const inkCanvas = document.createElement('canvas')
      const highlighterContext = highlighterCanvas.getContext('2d')
      const inkCanvasContext = inkCanvas.getContext('2d')
      if (!highlighterContext || !inkCanvasContext) {
        throw new Error('Could not create MusicXML annotation canvases.')
      }

      const viewBox = getSvgViewBox(sourceSvg)
      const fitScale = Math.min(
      pagesContainer.clientWidth / viewBox.width,
      pagesContainer.clientHeight / viewBox.height,
      )
      if (!Number.isFinite(fitScale) || fitScale <= 0) {
        throw new Error('The MusicXML reader has no visible page area.')
      }
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
      const pageWidth = viewBox.width * fitScale
      const pageHeight = viewBox.height * fitScale

      scoreSvg.setAttribute('width', `${pageWidth}`)
      scoreSvg.setAttribute('height', `${pageHeight}`)
      scoreSvg.style.width = `${pageWidth}px`
      scoreSvg.style.height = `${pageHeight}px`
      scoreSvg.style.display = 'block'

      pageContent.className = 'score-reader-page-content'
      pageContent.style.width = `${pageWidth}px`
      pageContent.style.height = `${pageHeight}px`
      pageContent.style.transform =
      `translate(${panRef.current.x}px, ${panRef.current.y}px) scale(${zoomRef.current})`
      pageContainer.className = 'score-reader-page score-reader-musicxml-page'

      for (const canvas of [highlighterCanvas, inkCanvas]) {
      canvas.width = Math.max(1, Math.round(pageWidth * pixelRatio))
      canvas.height = Math.max(1, Math.round(pageHeight * pixelRatio))
      canvas.style.width = `${pageWidth}px`
      canvas.style.height = `${pageHeight}px`
      }
      highlighterCanvas.className = 'score-reader-ink score-reader-highlighter'
      inkCanvas.className = 'score-reader-ink'
      pageContent.append(scoreSvg, highlighterCanvas, inkCanvas)
      pageContainer.append(pageContent)
      pagesContainer.append(pageContainer)
      activePageContentRef.current = pageContent

      annotations.pages.find((page) => page.pageNumber === currentPage)?.strokes.forEach((stroke) => {
      if (stroke.tool === 'highlighter') drawStroke(highlighterContext, highlighterCanvas, stroke)
      else drawStroke(inkCanvasContext, inkCanvas, stroke)
      })
      enableInk(
      pageContainer,
      highlighterCanvas,
      highlighterContext,
      inkCanvas,
      inkCanvasContext,
      scoreId,
      currentPage,
      annotations,
      inputModeRef,
      pointerKindsRef,
      )
    } catch (error) {
      pagesContainer.replaceChildren()
      setErrorMessage(error instanceof Error ? error.message : 'The MusicXML page could not be displayed.')
    }

    return () => {
      activePageContentRef.current = null
      pagesContainer.replaceChildren()
    }
  }, [annotationsReady, currentPage, score?.format, scoreId, viewportRevision])

  useEffect(() => {
    if (!fileUrl || !score || !pagesContainerRef.current) return

    const pagesContainer = pagesContainerRef.current
    const observer = new ResizeObserver(() => {
      renderedPagesRef.current.clear()
      renderingPagesRef.current.clear()
      renderGenerationRef.current += 1
      setViewportRevision((revision) => revision + 1)
    })
    observer.observe(pagesContainer)

    return () => observer.disconnect()
  }, [fileUrl, score])

  useEffect(() => {
    if (!annotationsReady || score?.format !== 'pdf' || !pdfRef.current || !annotationsRef.current || !pagesContainerRef.current) return

    let cancelled = false
    const pdf = pdfRef.current
    const annotations = annotationsRef.current
    const pagesContainer = pagesContainerRef.current
    const renderGeneration = renderGenerationRef.current
    pagesContainer.replaceChildren()

    function renderPage(pageNumber: number) {
      const cached = renderedPagesRef.current.get(pageNumber)
      if (cached) return Promise.resolve(cached)

      const existingRender = renderingPagesRef.current.get(pageNumber)
      if (existingRender) return existingRender

      const renderPromise = pdf.getPage(pageNumber).then(async (page) => {
        const pdfCanvas = document.createElement('canvas')
        const context = pdfCanvas.getContext('2d')
        if (!context) throw new Error('Could not create a PDF canvas.')

        const baseViewport = page.getViewport({ scale: 1 })
        const fitScale = Math.min(
          pagesContainer.clientWidth / baseViewport.width,
          pagesContainer.clientHeight / baseViewport.height,
        )
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
        const viewport = page.getViewport({ scale: fitScale * pixelRatio })
        pdfCanvas.width = viewport.width
        pdfCanvas.height = viewport.height
        pdfCanvas.style.width = `${viewport.width / pixelRatio}px`
        pdfCanvas.style.height = `${viewport.height / pixelRatio}px`
        await page.render({ canvasContext: context, viewport }).promise
        if (renderGenerationRef.current === renderGeneration) {
          renderedPagesRef.current.set(pageNumber, pdfCanvas)
        }
        return pdfCanvas
      })
      renderingPagesRef.current.set(pageNumber, renderPromise)
      void renderPromise.then(
        () => {
          if (renderingPagesRef.current.get(pageNumber) === renderPromise) {
            renderingPagesRef.current.delete(pageNumber)
          }
        },
        () => {
          if (renderingPagesRef.current.get(pageNumber) === renderPromise) {
            renderingPagesRef.current.delete(pageNumber)
          }
        },
      )
      return renderPromise
    }

    async function showPage() {
      try {
        const cachedPdfCanvas = await renderPage(currentPage)
        if (cancelled) return

        const pdfCanvas = cloneCanvas(cachedPdfCanvas)
        const pageContainer = document.createElement('div')
        const pageContent = document.createElement('div')
        const highlighterCanvas = document.createElement('canvas')
        const inkCanvas = document.createElement('canvas')
        const highlighterContext = highlighterCanvas.getContext('2d')
        const inkCanvasContext = inkCanvas.getContext('2d')
        if (!highlighterContext || !inkCanvasContext) {
          throw new Error('Could not create an annotation canvas.')
        }

        highlighterCanvas.width = pdfCanvas.width
        highlighterCanvas.height = pdfCanvas.height
        highlighterCanvas.style.width = pdfCanvas.style.width
        highlighterCanvas.style.height = pdfCanvas.style.height
        highlighterCanvas.className = 'score-reader-ink score-reader-highlighter'
        inkCanvas.width = pdfCanvas.width
        inkCanvas.height = pdfCanvas.height
        inkCanvas.style.width = pdfCanvas.style.width
        inkCanvas.style.height = pdfCanvas.style.height
        inkCanvas.className = 'score-reader-ink'
        pageContent.className = 'score-reader-page-content'
        pageContent.style.width = pdfCanvas.style.width
        pageContent.style.height = pdfCanvas.style.height
        pageContent.style.transform =
          `translate(${panRef.current.x}px, ${panRef.current.y}px) scale(${zoomRef.current})`
        pageContainer.className = 'score-reader-page'
        pageContent.append(pdfCanvas, highlighterCanvas, inkCanvas)
        pageContainer.append(pageContent)
        pagesContainer.append(pageContainer)
        activePageContentRef.current = pageContent

        annotations.pages.find((candidate) => candidate.pageNumber === currentPage)?.strokes.forEach(
          (stroke) => {
            if (stroke.tool === 'highlighter') {
              drawStroke(highlighterContext, highlighterCanvas, stroke)
            } else {
              drawStroke(inkCanvasContext, inkCanvas, stroke)
            }
          },
        )
        enableInk(
          pageContainer,
          highlighterCanvas,
          highlighterContext,
          inkCanvas,
          inkCanvasContext,
          scoreId,
          currentPage,
          annotations,
          inputModeRef,
          pointerKindsRef,
        )

        // Keep navigation immediate after the first page by filling the cache
        // in the background, one page at a time to limit memory/CPU spikes.
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          if (cancelled) return
          await renderPage(pageNumber)
        }
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(error instanceof Error ? error.message : 'The PDF could not be rendered.')
        }
      }
    }

    void showPage()

    return () => {
      cancelled = true
      activePageContentRef.current = null
      pagesContainer.replaceChildren()
    }
  }, [annotationsReady, currentPage, score?.format, scoreId, viewportRevision])

  const navigatePage = useCallback((direction: -1 | 1) => {
    const nextPage = currentPage + direction
    if (pageCount > 0 && direction === 1 && nextPage > pageCount && scoreIndex < scoreIds.length - 1) {
      setCurrentPage(1)
      setScoreIndex((index) => index + 1)
      return
    }
    if (direction === -1 && nextPage < 1 && scoreIndex > 0) {
      setCurrentPage(1)
      setScoreIndex((index) => index - 1)
      return
    }
    setCurrentPage(Math.max(1, Math.min(pageCount, nextPage)))
  }, [currentPage, pageCount, scoreIds.length, scoreIndex])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return

      const target = event.target as HTMLElement | null
      if (target?.isContentEditable ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT') return

      event.preventDefault()
      navigatePage(event.key === 'ArrowLeft' ? -1 : 1)
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [navigatePage])

  function updateViewport(zoom: number, pan: { x: number; y: number }) {
    const nextPan = zoom === 1 ? { x: 0, y: 0 } : pan
    zoomRef.current = zoom
    panRef.current = nextPan
    setZoomLevel(zoom)
    setPanOffset(nextPan)
  }

  return (
    <div
      className={'score-reader score-reader-' + inputMode}
      onPointerDownCapture={(event) => {
        const pointerKind = getPointerKind(event)
        pointerKindsRef.current.set(event.pointerId, pointerKind)
        // A pen contact should reveal the controls regardless of which reader
        // layer is under it (score, status text, or an overlay).
        if (pointerKindsRef.current.get(event.pointerId) === 'stylus') showHeader()
      }}
    >
      <div
        className={`score-reader-header-shell${isHeaderVisible ? '' : ' score-reader-header-shell-hidden'}`}
        onPointerDown={showHeader}
      >
        <PageHeader
          title={score?.title}
          actions={
            <>
              <IconButton
                icon={ArrowBendUpLeftIcon}
                onClick={onBack}
                variant='primary'
                label="Back"
              />
              <IconButton
                icon={HandIcon}
                label="Touch"
                variant="primary"
                className={inputMode === 'touch' ? 'score-reader-mode-active' : ''}
                onClick={() => {
                  inputModeRef.current = 'touch'
                  setInputMode('touch')
                }}
              />
              <IconButton
                icon={PencilSimpleIcon}
                label="Pen"
                variant="primary"
                className={inputMode === 'pen' ? 'score-reader-mode-active' : ''}
                onClick={() => {
                  inputModeRef.current = 'pen'
                  setInputMode('pen')
                }}
              />
              <IconButton
                icon={HighlighterIcon}
                label="Highlighter"
                variant="primary"
                className={inputMode === 'highlighter' ? 'score-reader-mode-active' : ''}
                onClick={() => {
                  inputModeRef.current = 'highlighter'
                  setInputMode('highlighter')
                }}
              />
              <IconButton
                icon={EraserIcon}
                label="Eraser"
                variant="primary"
                className={inputMode === 'eraser' ? 'score-reader-mode-active' : ''}
                onClick={() => {
                  inputModeRef.current = 'eraser'
                  setInputMode('eraser')
                }}
              />
            </>
          }
        />
      </div>

      {errorMessage && <p className="score-reader-error" role="alert">{errorMessage}</p>}
      {isRenderingMusicXml && <p className="score-reader-status" role="status">Rendering score…</p>}
      <div
        ref={musicXmlStagingRef}
        className="score-reader-musicxml-staging"
        aria-hidden="true"
      />
      <div
        ref={musicXmlPrefetchStagingRef}
        className="score-reader-musicxml-staging"
        aria-hidden="true"
      />
      {score?.format && (
        <div
          ref={pagesContainerRef}
          className="score-reader-pages"
          onPointerDown={(event) => {
            showHeader()
            const pointerKind = pointerKindsRef.current.get(event.pointerId) ?? getPointerKind(event)
            const isNavigationPointer = inputModeRef.current === 'touch' &&
              pointerKind === 'touch'
            if (isNavigationPointer) {
              // Keep the browser from starting its own page-level gesture.
              // The score reader owns touch gestures so that
              // only the score content changes scale and the header remains fixed.
              event.preventDefault()
              event.currentTarget.setPointerCapture(event.pointerId)
              if (pointerKind === 'touch') {
                touchPointsRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
              }
              if (pointerKind === 'touch' && touchPointsRef.current.size === 2) {
                const points = [...touchPointsRef.current.values()]
                const first = points[0]
                const second = points[1]
                if (first && second) {
                  const midpoint = {
                    x: (first.x + second.x) / 2,
                    y: (first.y + second.y) / 2,
                  }
                  pinchStartRef.current = {
                    distance: Math.hypot(second.x - first.x, second.y - first.y),
                    zoom: zoomRef.current,
                    pan: { ...panRef.current },
                    midpoint,
                  }
                  wasPinchingRef.current = true
                  panStartRef.current = null
                  navigationStartRef.current = undefined
                }
              } else if (pointerKind === 'touch' && zoomRef.current > 1) {
                panStartRef.current = {
                  x: event.clientX,
                  y: event.clientY,
                  pan: { ...panRef.current },
                }
              }
            }
            if (isNavigationPointer) {
              navigationStartRef.current = { x: event.clientX, y: event.clientY }
            }
          }}
          onPointerMove={(event) => {
            if (pointerKindsRef.current.get(event.pointerId) !== 'touch' ||
              inputModeRef.current !== 'touch') return
            event.preventDefault()
            const points = touchPointsRef.current
            if (!points.has(event.pointerId)) return
            points.set(event.pointerId, { x: event.clientX, y: event.clientY })
            if (pinchStartRef.current && points.size >= 2) {
              const currentPoints = [...points.values()]
              const first = currentPoints[0]
              const second = currentPoints[1]
              if (!first || !second) return
              const distance = Math.hypot(second.x - first.x, second.y - first.y)
              const scale = distance / pinchStartRef.current.distance
              const nextZoom = Math.max(1, Math.min(3, pinchStartRef.current.zoom * scale))
              const midpoint = {
                x: (first.x + second.x) / 2,
                y: (first.y + second.y) / 2,
              }
              const containerBounds = event.currentTarget.getBoundingClientRect()
              const containerCenter = {
                x: containerBounds.left + containerBounds.width / 2,
                y: containerBounds.top + containerBounds.height / 2,
              }
              const startAnchor = {
                x: pinchStartRef.current.midpoint.x - containerCenter.x - pinchStartRef.current.pan.x,
                y: pinchStartRef.current.midpoint.y - containerCenter.y - pinchStartRef.current.pan.y,
              }
              const nextPan = {
                x: midpoint.x - containerCenter.x - startAnchor.x * scale,
                y: midpoint.y - containerCenter.y - startAnchor.y * scale,
              }
              updateViewport(nextZoom, nextPan)
              event.preventDefault()
            } else if (panStartRef.current && points.size === 1 && zoomRef.current > 1) {
              const panStart = panStartRef.current
              const nextPan = {
                x: panStart.pan.x + event.clientX - panStart.x,
                y: panStart.pan.y + event.clientY - panStart.y,
              }
              if (Math.hypot(event.clientX - panStart.x, event.clientY - panStart.y) > 4) {
                wasPanningRef.current = true
              }
              updateViewport(zoomRef.current, nextPan)
              event.preventDefault()
            }
          }}
          onPointerUp={(event) => {
            const pointerKind = pointerKindsRef.current.get(event.pointerId) ?? getPointerKind(event)
            pointerKindsRef.current.delete(event.pointerId)
            const isNavigationPointer = inputModeRef.current === 'touch' &&
              pointerKind === 'touch'
            if (isNavigationPointer && event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId)
            }
            if (pointerKind === 'touch') {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId)
              }
              touchPointsRef.current.delete(event.pointerId)
              if (pinchStartRef.current) {
                pinchStartRef.current = null
                navigationStartRef.current = undefined
              }
              if (wasPinchingRef.current) {
                wasPinchingRef.current = touchPointsRef.current.size > 0
                return
              }
              if (wasPanningRef.current) {
                wasPanningRef.current = false
                panStartRef.current = null
                return
              }
            }
            const start = navigationStartRef.current
            navigationStartRef.current = undefined
            if (!start || pointerKind !== 'touch') return

            const horizontalDistance = event.clientX - start.x
            const verticalDistance = event.clientY - start.y
            if (Math.abs(horizontalDistance) > 40 &&
              Math.abs(horizontalDistance) > Math.abs(verticalDistance)) {
              navigatePage(horizontalDistance < 0 ? 1 : -1)
            } else if (Math.abs(horizontalDistance) < 20 && Math.abs(verticalDistance) < 20) {
              const edgeZoneWidth = Math.min(120, window.innerWidth * 0.2)
              const isEdgeTap = event.clientX <= edgeZoneWidth ||
                event.clientX >= window.innerWidth - edgeZoneWidth
              if (isEdgeTap) {
                navigatePage(event.clientX < window.innerWidth / 2 ? -1 : 1)
              } else {
                showHeader()
              }
            }
          }}
          onPointerCancel={(event) => {
            const pointerKind = pointerKindsRef.current.get(event.pointerId) ?? getPointerKind(event)
            const isNavigationPointer = inputModeRef.current === 'touch' &&
              pointerKind === 'touch'
            if (isNavigationPointer &&
              event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId)
            }
            navigationStartRef.current = undefined
            panStartRef.current = null
            wasPanningRef.current = false
            touchPointsRef.current.clear()
            pinchStartRef.current = null
            wasPinchingRef.current = false
            pointerKindsRef.current.delete(event.pointerId)
          }}
          onWheel={(event) => {
            if (!event.ctrlKey) return
            event.preventDefault()
            const nextZoom = Math.max(1, Math.min(3, zoomRef.current - event.deltaY * 0.01))
            updateViewport(nextZoom, panRef.current)
          }}
        />
      )}
    </div>
  )
}

function cloneCanvas(source: HTMLCanvasElement) {
  const clone = document.createElement('canvas')
  const context = clone.getContext('2d')
  if (!context) throw new Error('Could not create a PDF canvas.')

  clone.width = source.width
  clone.height = source.height
  clone.style.width = source.style.width
  clone.style.height = source.style.height
  context.drawImage(source, 0, 0)
  return clone
}

function getSvgViewBox(svg: SVGSVGElement) {
  const viewBox = svg.viewBox.baseVal
  if (viewBox.width > 0 && viewBox.height > 0) {
    return { width: viewBox.width, height: viewBox.height }
  }

  const width = Number.parseFloat(svg.getAttribute('width') ?? '')
  const height = Number.parseFloat(svg.getAttribute('height') ?? '')
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('MusicXML renderer returned a page with no dimensions.')
  }
  return { width, height }
}

function enableInk(
  eventTarget: HTMLDivElement,
  highlighterCanvas: HTMLCanvasElement,
  highlighterContext: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  scoreId: string,
  pageNumber: number,
  annotations: AnnotationDocument,
  inputModeRef: { current: ReaderInputMode },
  pointerKindsRef: { current: Map<number, PointerKind> },
) {
  let points: Point[] = []
  let strokeMode: 'draw' | 'erase' | undefined
  let strokeTool: 'pen' | 'highlighter' = 'pen'

  function getPoint(event: PointerEvent): Point {
    const bounds = canvas.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
    }
  }

  function drawCurrentStroke() {
    if (points.length < 2) return
    const previous = points[points.length - 2]
    const current = points[points.length - 1]
    if (!previous || !current) return

    const targetContext = strokeTool === 'highlighter' ? highlighterContext : context
    const targetCanvas = strokeTool === 'highlighter' ? highlighterCanvas : canvas
    targetContext.beginPath()
    targetContext.moveTo(previous.x * targetCanvas.width, previous.y * targetCanvas.height)
    targetContext.lineTo(current.x * targetCanvas.width, current.y * targetCanvas.height)
    targetContext.strokeStyle = strokeTool === 'highlighter' ? '#ffeb3b' : '#000000'
    targetContext.lineWidth = strokeTool === 'highlighter' ? 18 : 3
    targetContext.globalAlpha = 1
    targetContext.lineCap = 'round'
    targetContext.lineJoin = 'round'
    targetContext.stroke()
  }

  eventTarget.addEventListener('pointerdown', (event) => {
    const pointerKind = pointerKindsRef.current.get(event.pointerId) ?? getPointerKind(event)
    // Styluses (including mouse events synthesized by WebKitGTK for the
    // stylus) always ink, even when Touch mode is selected. Touch input inks
    // only in Pen/Eraser modes; Touch mode reserves it for navigation.
    if (pointerKind === 'stylus') {
      strokeMode = inputModeRef.current === 'eraser' ? 'erase' : 'draw'
      strokeTool = inputModeRef.current === 'highlighter' ? 'highlighter' : 'pen'
      // A stylus is always an annotation input, even while Touch mode is
      // active. Keep the gesture from bubbling into the reader's touch/mouse
      // navigation handler after this page starts owning it.
      event.stopPropagation()
    } else if (pointerKind === 'touch' || pointerKind === 'mouse') {
      if (inputModeRef.current === 'touch') return
      strokeMode = inputModeRef.current === 'eraser' ? 'erase' : 'draw'
      strokeTool = inputModeRef.current === 'highlighter' ? 'highlighter' : 'pen'
    } else {
      // Unknown pointer types are ignored rather than risking ink.
      return
    }

    event.preventDefault()
    eventTarget.setPointerCapture(event.pointerId)
    const point = getPoint(event)
    if (strokeMode === 'erase') {
      eraseAtPoint(point)
    } else {
      points = [point]
    }
  })

  eventTarget.addEventListener('pointercancel', (event) => {
    if (!eventTarget.hasPointerCapture(event.pointerId)) return
    eventTarget.releasePointerCapture(event.pointerId)
    points = []
    strokeMode = undefined
    strokeTool = 'pen'
  })

  eventTarget.addEventListener('pointermove', (event) => {
    if (!eventTarget.hasPointerCapture(event.pointerId)) return
    event.preventDefault()
    if (strokeMode === 'erase') {
      eraseAtPoint(getPoint(event))
      return
    }
    points.push(getPoint(event))
    drawCurrentStroke()
  })

  eventTarget.addEventListener('pointerup', (event) => {
    if (!eventTarget.hasPointerCapture(event.pointerId)) return
    eventTarget.releasePointerCapture(event.pointerId)
    if (strokeMode === 'draw' && points.length > 1) {
      const stroke: Stroke = {
        id: crypto.randomUUID(),
        tool: strokeTool,
        color: strokeTool === 'highlighter' ? '#ffeb3b' : '#000000',
        width: strokeTool === 'highlighter' ? 18 : 3,
        opacity: strokeTool === 'highlighter' ? 0.35 : 1,
        points,
        createdAt: new Date().toISOString(),
      }
      void cadence.services.annotations.addStroke(scoreId, pageNumber, stroke).catch(() => undefined)
      const page = annotations.pages.find((candidate) => candidate.pageNumber === pageNumber)
      if (page) page.strokes.push(stroke)
      else annotations.pages.push({ pageNumber, strokes: [stroke] })
    }
    points = []
    strokeMode = undefined
    strokeTool = 'pen'
  })

  function eraseAtPoint(point: Point) {
    const page = annotations.pages.find((candidate) => candidate.pageNumber === pageNumber)
    if (!page) return

    const erasedStroke = page.strokes.find((stroke) => {
      const threshold = Math.max(0.02, stroke.width / canvas.width * 2)
      return stroke.points.some((strokePoint, index) => {
        const nextPoint = stroke.points[index + 1]
        return distanceToSegment(point, strokePoint, nextPoint ?? strokePoint) <= threshold
      })
    })

    if (!erasedStroke) return
    page.strokes = page.strokes.filter((stroke) => stroke.id !== erasedStroke.id)
    highlighterContext.clearRect(0, 0, highlighterCanvas.width, highlighterCanvas.height)
    context.clearRect(0, 0, canvas.width, canvas.height)
    page.strokes.forEach((stroke) => {
      if (stroke.tool === 'highlighter') {
        drawStroke(highlighterContext, highlighterCanvas, stroke)
      } else {
        drawStroke(context, canvas, stroke)
      }
    })
    void cadence.services.annotations.deleteStroke(scoreId, pageNumber, erasedStroke.id).catch(() => undefined)
  }
}

function getPointerKind(event: {
  pointerType: string
  pressure: number
  width: number
  height: number
}): PointerKind {
  if (isStylusPointer(event)) return 'stylus'
  if (event.pointerType === 'touch') return 'touch'
  if (event.pointerType === 'mouse') return 'mouse'
  return 'unknown'
}

function isStylusPointer(event: {
  pointerType: string
  pressure: number
  width: number
  height: number
}) {
  // WebKitGTK reports this Wacom stylus as a mouse, including the same
  // pressure value as a physical mouse. Treat mouse input as stylus input so
  // it remains usable for annotation in Touch mode.
  if (event.pointerType === 'pen' || event.pointerType === 'mouse') return true

  // Some Linux/WebView input stacks expose an active stylus as `touch`.
  // Contact size is the useful signal in that case: a stylus contact is
  // typically only a few CSS pixels, while a finger is much larger. Do not
  // require pressure here because WebView may report zero on pointerdown.
  return event.pointerType === 'touch' &&
    event.width > 0 && event.width <= 4 &&
    event.height > 0 && event.height <= 4
}

function distanceToSegment(point: Point, start: Point, end: Point) {
  const segmentX = end.x - start.x
  const segmentY = end.y - start.y
  const segmentLengthSquared = segmentX * segmentX + segmentY * segmentY
  if (segmentLengthSquared === 0) {
    return Math.hypot(point.x - start.x, point.y - start.y)
  }

  const projection = Math.max(
    0,
    Math.min(
      1,
      ((point.x - start.x) * segmentX + (point.y - start.y) * segmentY) / segmentLengthSquared,
    ),
  )
  const closestX = start.x + projection * segmentX
  const closestY = start.y + projection * segmentY
  return Math.hypot(point.x - closestX, point.y - closestY)
}

function drawStroke(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  stroke: Stroke,
) {
  if (stroke.points.length === 0) return

  context.beginPath()
  stroke.points.forEach((point, index) => {
    const x = point.x * canvas.width
    const y = point.y * canvas.height
    if (index === 0) context.moveTo(x, y)
    else context.lineTo(x, y)
  })
  const isHighlighter = stroke.tool === 'highlighter'
  context.strokeStyle = isHighlighter ? '#ffeb3b' : stroke.color
  context.lineWidth = isHighlighter ? Math.max(stroke.width, 18) : stroke.width
  // Highlighters are rendered into a separate opaque mask canvas. The canvas
  // itself supplies the fixed transparency so overlapping marks do not stack.
  context.globalAlpha = isHighlighter ? 1 : stroke.opacity
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.stroke()
  context.globalAlpha = 1
}
