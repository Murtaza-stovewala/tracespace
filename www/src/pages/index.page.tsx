import {useState, useCallback, useRef} from 'preact/hooks'
import JSZip from 'jszip'
import {read, plot, renderLayers, renderBoard, stringifySvg} from '@tracespace/core'
import type {RenderBoardResult} from '@tracespace/core'

// Known Gerber / drill file extensions (lowercase)
const GERBER_EXTENSIONS = new Set([
  '.gbr', '.gtl', '.gbl', '.gts', '.gbs', '.gto', '.gbo', '.ger',
  '.gko', '.gm1', '.gm2', '.gm3', '.gm4', '.gm5', '.gm6',
  '.drl', '.xnc', '.exc', '.ncd', '.drd', '.nc', '.cnc', '.txt',
  // Eagle legacy / other CADs
  '.cmp', '.sol', '.stc', '.sts', '.plc', '.pls', '.crc', '.crs',
  '.top', '.bot', '.tsm', '.bsm', '.tsk', '.bsk', '.tsp', '.bsp',
  '.smt', '.smb', '.sst', '.ssb', '.spt', '.spb',
  '.dim', '.mil', '.gml', '.fab', '.xln', '.tap', '.npt',
  '.art', '.gbx', '.pho', '.gtp', '.gbp'
])

// Paths to skip inside a ZIP (Mac metadata, system folders)
const SKIP_PREFIXES = ['__macosx/', '.ds_store']

function isGerberFilename(name: string): boolean {
  const lower = name.toLowerCase()
  if (SKIP_PREFIXES.some(p => lower.startsWith(p))) return false
  const dot = lower.lastIndexOf('.')
  if (dot === -1) return false
  const ext = lower.slice(dot)
  // Check exact match or regex for inner layers like .ly1, .gp1, .in1
  if (GERBER_EXTENSIONS.has(ext)) return true
  if (/^\.(ly|gp|in|gm)\d+$/.test(ext)) return true
  return false
}

async function extractZip(zipFile: File): Promise<File[]> {
  const zip = await JSZip.loadAsync(zipFile)
  const results: File[] = []

  await Promise.all(
    Object.entries(zip.files).map(async ([path, entry]) => {
      if (entry.dir) return
      const filename = path.split('/').pop() ?? path
      if (!isGerberFilename(path)) return
      const blob = await entry.async('blob')
      results.push(new File([blob], filename))
    })
  )

  return results
}

interface ViewerState {
  status: 'idle' | 'loading' | 'done' | 'error'
  loadingStep: 'extracting' | 'rendering' | ''
  topSvg: string
  bottomSvg: string
  errorMessage: string
  fileNames: string[]
  activeView: 'top' | 'bottom'
}

export function Page(): JSX.Element {
  const [state, setState] = useState<ViewerState>({
    status: 'idle',
    loadingStep: '',
    topSvg: '',
    bottomSvg: '',
    errorMessage: '',
    fileNames: [],
    activeView: 'top',
  })
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dropZoneRef = useRef<HTMLDivElement>(null)
  const [isDragging, setIsDragging] = useState(false)

  const processFiles = useCallback(async (rawFiles: File[]) => {
    if (rawFiles.length === 0) return

    setState(s => ({...s, status: 'loading', loadingStep: 'extracting', errorMessage: ''}))

    try {
      // Separate ZIPs from plain Gerber files
      const zips = rawFiles.filter(f => f.name.toLowerCase().endsWith('.zip'))
      const gerbers = rawFiles.filter(f => !f.name.toLowerCase().endsWith('.zip') && isGerberFilename(f.name))

      // Extract all ZIPs
      const extractedArrays = await Promise.all(zips.map(extractZip))
      const extractedFiles = extractedArrays.flat()

      const allFiles = [...gerbers, ...extractedFiles]

      if (allFiles.length === 0) {
        throw new Error(
          zips.length > 0
            ? 'No Gerber files found inside the ZIP archive. Make sure it contains .gbr, .gtl, .gbl, .drl, etc. files.'
            : 'No recognised Gerber files selected. Please choose .gbr, .gtl, .gbl, .drl (or a .zip containing them).'
        )
      }

      setState(s => ({...s, loadingStep: 'rendering'}))

      const readResult = await read(allFiles)
      const plotResult = plot(readResult)
      const renderLayersResult = renderLayers(plotResult)
      const board: RenderBoardResult = renderBoard(renderLayersResult)

      const topSvg = stringifySvg(board.top)
      const bottomSvg = stringifySvg(board.bottom)

      // Build display-friendly file names
      const zipNames = zips.map(z => `📦 ${z.name} (${extractedFiles.length} files extracted)`)
      const gerberNames = gerbers.map(g => g.name)
      const displayNames = [...zipNames, ...gerberNames]

      setState(s => ({
        ...s,
        status: 'done',
        loadingStep: '',
        topSvg,
        bottomSvg,
        fileNames: displayNames,
        activeView: 'top',
      }))
    } catch (err) {
      setState(s => ({
        ...s,
        status: 'error',
        loadingStep: '',
        errorMessage: err instanceof Error ? err.message : String(err),
      }))
    }
  }, [])

  const handleFileChange = useCallback(
    (e: Event) => {
      const input = e.target as HTMLInputElement
      if (input.files) {
        void processFiles(Array.from(input.files))
      }
    },
    [processFiles]
  )

  const handleDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault()
      setIsDragging(false)
      if (e.dataTransfer?.files) {
        void processFiles(Array.from(e.dataTransfer.files))
      }
    },
    [processFiles]
  )

  const handleDragOver = useCallback((e: DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback(() => {
    setIsDragging(false)
  }, [])

  const handleReset = useCallback(() => {
    setState({
      status: 'idle',
      loadingStep: '',
      topSvg: '',
      bottomSvg: '',
      errorMessage: '',
      fileNames: [],
      activeView: 'top',
    })
    if (fileInputRef.current) fileInputRef.current.value = ''
  }, [])

  const setActiveView = useCallback((view: 'top' | 'bottom') => {
    setState(s => ({...s, activeView: view}))
  }, [])

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');

        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

        body {
          font-family: 'Inter', sans-serif;
          background: #0a0e1a;
          color: #e2e8f0;
          min-height: 100vh;
        }

        .viewer-shell {
          min-height: 100vh;
          display: flex;
          flex-direction: column;
          background: radial-gradient(ellipse at 20% 0%, #1a1f35 0%, #0a0e1a 60%);
        }

        /* ── HEADER ── */
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 1rem 2rem;
          border-bottom: 1px solid rgba(255,255,255,0.06);
          background: rgba(255,255,255,0.02);
          backdrop-filter: blur(10px);
        }
        .header-brand {
          display: flex;
          align-items: center;
          gap: 0.75rem;
        }
        .header-logo {
          width: 32px;
          height: 32px;
          background: linear-gradient(135deg, #3b82f6, #8b5cf6);
          border-radius: 8px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 16px;
          font-weight: 700;
          color: #fff;
          flex-shrink: 0;
        }
        .header-title {
          font-size: 1.1rem;
          font-weight: 700;
          background: linear-gradient(90deg, #93c5fd, #c4b5fd);
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
          background-clip: text;
        }
        .header-sub {
          font-size: 0.7rem;
          color: #64748b;
          font-weight: 500;
          letter-spacing: 0.05em;
          text-transform: uppercase;
        }
        .header-badge {
          font-size: 0.7rem;
          font-weight: 600;
          padding: 0.2rem 0.6rem;
          border-radius: 999px;
          background: rgba(59,130,246,0.15);
          color: #60a5fa;
          border: 1px solid rgba(59,130,246,0.3);
          letter-spacing: 0.04em;
        }

        /* ── MAIN CONTENT ── */
        .main-content {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 2rem;
        }

        /* ── DROP ZONE ── */
        .drop-zone {
          width: 100%;
          max-width: 640px;
          border: 2px dashed rgba(99,102,241,0.4);
          border-radius: 20px;
          padding: 3.5rem 2rem;
          text-align: center;
          cursor: pointer;
          transition: all 0.25s ease;
          background: rgba(255,255,255,0.02);
          position: relative;
        }
        .drop-zone:hover, .drop-zone.dragging {
          border-color: #818cf8;
          background: rgba(99,102,241,0.07);
          transform: translateY(-2px);
          box-shadow: 0 20px 60px rgba(99,102,241,0.15);
        }
        .drop-icon {
          font-size: 3rem;
          margin-bottom: 1rem;
          display: block;
          filter: drop-shadow(0 0 20px rgba(139,92,246,0.5));
        }
        .drop-title {
          font-size: 1.25rem;
          font-weight: 600;
          color: #e2e8f0;
          margin-bottom: 0.5rem;
        }
        .drop-subtitle {
          font-size: 0.875rem;
          color: #64748b;
          margin-bottom: 1.5rem;
          line-height: 1.5;
        }
        .drop-btn {
          display: inline-flex;
          align-items: center;
          gap: 0.5rem;
          padding: 0.65rem 1.5rem;
          background: linear-gradient(135deg, #3b82f6, #8b5cf6);
          color: #fff;
          border: none;
          border-radius: 10px;
          font-size: 0.875rem;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.2s ease;
          box-shadow: 0 4px 15px rgba(99,102,241,0.3);
          font-family: 'Inter', sans-serif;
        }
        .drop-btn:hover {
          transform: translateY(-1px);
          box-shadow: 0 6px 20px rgba(99,102,241,0.45);
        }
        .drop-formats {
          margin-top: 1.5rem;
          display: flex;
          gap: 0.5rem;
          justify-content: center;
          flex-wrap: wrap;
        }
        .format-tag {
          font-size: 0.7rem;
          font-weight: 600;
          font-family: 'JetBrains Mono', monospace;
          padding: 0.2rem 0.55rem;
          border-radius: 5px;
          background: rgba(255,255,255,0.05);
          border: 1px solid rgba(255,255,255,0.1);
          color: #94a3b8;
          letter-spacing: 0.03em;
        }
        .zip-tag {
          background: rgba(99,102,241,0.15);
          border-color: rgba(99,102,241,0.4);
          color: #a5b4fc;
        }
        .hidden-input { display: none; }

        /* ── LOADING ── */
        .loading-state {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 1.25rem;
          padding: 3rem;
        }
        .spinner {
          width: 48px;
          height: 48px;
          border: 3px solid rgba(139,92,246,0.2);
          border-top-color: #8b5cf6;
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }
        .loading-text {
          font-size: 0.95rem;
          color: #94a3b8;
          font-weight: 500;
        }
        .loading-sub {
          font-size: 0.78rem;
          color: #475569;
          font-weight: 400;
        }

        /* ── ERROR ── */
        .error-box {
          width: 100%;
          max-width: 560px;
          padding: 1.5rem;
          background: rgba(239,68,68,0.08);
          border: 1px solid rgba(239,68,68,0.25);
          border-radius: 12px;
          text-align: center;
        }
        .error-icon { font-size: 2rem; display: block; margin-bottom: 0.75rem; }
        .error-title { font-size: 1rem; font-weight: 600; color: #fca5a5; margin-bottom: 0.5rem; }
        .error-message {
          font-size: 0.8rem;
          color: #f87171;
          font-family: 'JetBrains Mono', monospace;
          margin-bottom: 1.25rem;
          word-break: break-all;
        }

        /* ── RESULT ── */
        .result-wrapper {
          width: 100%;
          max-width: 960px;
          display: flex;
          flex-direction: column;
          gap: 1.5rem;
        }
        .result-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 1rem;
          flex-wrap: wrap;
        }
        .result-meta {
          display: flex;
          flex-direction: column;
          gap: 0.25rem;
        }
        .result-label {
          font-size: 0.75rem;
          color: #64748b;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }
        .result-files {
          display: flex;
          flex-wrap: wrap;
          gap: 0.35rem;
          max-width: 600px;
        }
        .file-chip {
          font-size: 0.7rem;
          font-family: 'JetBrains Mono', monospace;
          padding: 0.2rem 0.55rem;
          background: rgba(255,255,255,0.06);
          border: 1px solid rgba(255,255,255,0.1);
          border-radius: 5px;
          color: #94a3b8;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 180px;
        }
        .result-actions {
          display: flex;
          gap: 0.75rem;
          align-items: center;
        }
        .btn-reset {
          padding: 0.5rem 1.1rem;
          background: rgba(255,255,255,0.06);
          border: 1px solid rgba(255,255,255,0.12);
          border-radius: 8px;
          font-size: 0.8rem;
          font-weight: 600;
          color: #94a3b8;
          cursor: pointer;
          transition: all 0.2s;
          font-family: 'Inter', sans-serif;
        }
        .btn-reset:hover {
          background: rgba(255,255,255,0.1);
          color: #e2e8f0;
        }

        /* ── VIEW TABS ── */
        .view-tabs {
          display: flex;
          background: rgba(255,255,255,0.04);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 10px;
          padding: 3px;
          gap: 2px;
        }
        .view-tab {
          padding: 0.45rem 1.1rem;
          border-radius: 7px;
          font-size: 0.8rem;
          font-weight: 600;
          cursor: pointer;
          border: none;
          transition: all 0.2s;
          font-family: 'Inter', sans-serif;
          color: #64748b;
          background: transparent;
          display: flex;
          align-items: center;
          gap: 0.4rem;
        }
        .view-tab.active {
          background: linear-gradient(135deg, #3b82f6, #8b5cf6);
          color: #fff;
          box-shadow: 0 2px 10px rgba(99,102,241,0.35);
        }
        .view-tab:hover:not(.active) { color: #c4b5fd; }

        /* ── PCB CANVAS ── */
        .pcb-canvas {
          width: 100%;
          background: rgba(255,255,255,0.02);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 16px;
          overflow: hidden;
          position: relative;
        }
        .pcb-canvas-inner {
          padding: 2.5rem;
          display: flex;
          align-items: center;
          justify-content: center;
          min-height: 400px;
          background:
            repeating-linear-gradient(0deg, transparent, transparent 24px, rgba(255,255,255,0.02) 24px, rgba(255,255,255,0.02) 25px),
            repeating-linear-gradient(90deg, transparent, transparent 24px, rgba(255,255,255,0.02) 24px, rgba(255,255,255,0.02) 25px);
        }
        .pcb-canvas-inner svg {
          max-width: 100%;
          max-height: 60vh;
          border-radius: 4px;
          filter: drop-shadow(0 0 40px rgba(0,200,100,0.2));
        }
        .pcb-corner {
          position: absolute;
          width: 12px;
          height: 12px;
          border-color: rgba(99,102,241,0.4);
          border-style: solid;
        }
        .pcb-corner.tl { top: 10px; left: 10px; border-width: 1px 0 0 1px; border-radius: 2px 0 0 0; }
        .pcb-corner.tr { top: 10px; right: 10px; border-width: 1px 1px 0 0; border-radius: 0 2px 0 0; }
        .pcb-corner.bl { bottom: 10px; left: 10px; border-width: 0 0 1px 1px; border-radius: 0 0 0 2px; }
        .pcb-corner.br { bottom: 10px; right: 10px; border-width: 0 1px 1px 0; border-radius: 0 0 2px 0; }

        .view-pill {
          position: absolute;
          bottom: 14px;
          right: 14px;
          font-size: 0.68rem;
          font-weight: 600;
          font-family: 'JetBrains Mono', monospace;
          padding: 0.2rem 0.6rem;
          border-radius: 6px;
          background: rgba(0,0,0,0.5);
          border: 1px solid rgba(255,255,255,0.1);
          color: #64748b;
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }

        /* ── INFO STRIP ── */
        .info-strip {
          display: flex;
          gap: 1rem;
          flex-wrap: wrap;
        }
        .info-card {
          flex: 1;
          min-width: 140px;
          padding: 0.75rem 1rem;
          background: rgba(255,255,255,0.03);
          border: 1px solid rgba(255,255,255,0.07);
          border-radius: 10px;
          display: flex;
          align-items: center;
          gap: 0.6rem;
        }
        .info-icon { font-size: 1.1rem; }
        .info-label { font-size: 0.7rem; color: #64748b; font-weight: 500; }
        .info-value { font-size: 0.85rem; font-weight: 600; color: #e2e8f0; }

        /* ── FOOTER ── */
        .footer {
          text-align: center;
          padding: 1rem;
          font-size: 0.72rem;
          color: #334155;
          border-top: 1px solid rgba(255,255,255,0.04);
        }
        .footer a { color: #475569; text-decoration: none; }
        .footer a:hover { color: #94a3b8; }
      `}</style>

      <div class="viewer-shell">
        {/* ── HEADER ── */}
        <header class="header">
          <div class="header-brand">
            <div class="header-logo">⬡</div>
            <div>
              <div class="header-title">Gerber Viewer</div>
              <div class="header-sub">Powered by tracespace</div>
            </div>
          </div>
          <span class="header-badge">✦ Online PCB Viewer</span>
        </header>

        {/* ── MAIN ── */}
        <main class="main-content">
          {state.status === 'idle' && (
            <div
              id="drop-zone"
              ref={dropZoneRef}
              class={`drop-zone${isDragging ? ' dragging' : ''}`}
              onDrop={handleDrop}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onClick={() => fileInputRef.current?.click()}
            >
              <span class="drop-icon">🖥️</span>
              <p class="drop-title">Drop your Gerber files here</p>
              <p class="drop-subtitle">
                Upload all your PCB layer files at once.<br />
                The viewer will auto-detect layer types and render your board.
              </p>
              <button id="browse-btn" class="drop-btn" type="button">
                📁 Browse Files
              </button>
              <div class="drop-formats">
                {['.zip', '.gbr', '.gtl', '.gbl', '.gts', '.gbs', '.gto', '.gbo', '.drl', '.cmp', '.sol', '.stc', '.sts', '.plc'].map(f => (
                  <span key={f} class={`format-tag${f === '.zip' ? ' zip-tag' : ''}`}>{f}</span>
                ))}
              </div>
              <input
                ref={fileInputRef}
                class="hidden-input"
                type="file"
                id="gerber-file-input"
                multiple
                accept=".zip,.gbr,.gtl,.gbl,.gts,.gbs,.gto,.gbo,.ger,.drl,.xnc,.exc,.ncd,.drd,.nc,.txt,.cmp,.sol,.stc,.sts,.plc,.pls,.crc,.crs,.top,.bot,.tsm,.bsm,.tsk,.bsk,.tsp,.bsp,.smt,.smb,.sst,.ssb,.spt,.spb,.dim,.mil,.gml,.fab,.xln,.tap,.npt,.art,.gbx,.pho,.gtp,.gbp"
                onChange={handleFileChange}
              />
            </div>
          )}

          {state.status === 'loading' && (
            <div class="loading-state">
              <div class="spinner" />
              <p class="loading-text">
                {state.loadingStep === 'extracting' ? '📦 Extracting ZIP archive…' : '🔧 Rendering your PCB…'}
              </p>
              <p class="loading-sub">
                {state.loadingStep === 'extracting'
                  ? 'Reading Gerber files inside the archive'
                  : 'Parsing layers · Plotting · Rendering SVG'}
              </p>
            </div>
          )}

          {state.status === 'error' && (
            <div class="error-box">
              <span class="error-icon">⚠️</span>
              <p class="error-title">Render failed</p>
              <p class="error-message">{state.errorMessage}</p>
              <button id="try-again-btn" class="drop-btn" type="button" onClick={handleReset}>
                Try again
              </button>
            </div>
          )}

          {state.status === 'done' && (
            <div class="result-wrapper">
              {/* Header row */}
              <div class="result-header">
                <div class="result-meta">
                  <span class="result-label">{state.fileNames.length} file{state.fileNames.length !== 1 ? 's' : ''} loaded</span>
                  <div class="result-files">
                    {state.fileNames.map(n => (
                      <span key={n} class="file-chip" title={n}>{n}</span>
                    ))}
                  </div>
                </div>
                <div class="result-actions">
                  <div class="view-tabs">
                    <button
                      id="view-top-btn"
                      type="button"
                      class={`view-tab${state.activeView === 'top' ? ' active' : ''}`}
                      onClick={() => setActiveView('top')}
                    >
                      ▲ Top
                    </button>
                    <button
                      id="view-bottom-btn"
                      type="button"
                      class={`view-tab${state.activeView === 'bottom' ? ' active' : ''}`}
                      onClick={() => setActiveView('bottom')}
                    >
                      ▼ Bottom
                    </button>
                  </div>
                  <button id="load-new-btn" class="btn-reset" type="button" onClick={handleReset}>
                    ↺ Load new
                  </button>
                </div>
              </div>

              {/* Info strip */}
              <div class="info-strip">
                <div class="info-card">
                  <span class="info-icon">🔲</span>
                  <div>
                    <div class="info-label">View</div>
                    <div class="info-value">{state.activeView === 'top' ? 'Top side' : 'Bottom side'}</div>
                  </div>
                </div>
                <div class="info-card">
                  <span class="info-icon">📂</span>
                  <div>
                    <div class="info-label">Layers</div>
                    <div class="info-value">{state.fileNames.length} files</div>
                  </div>
                </div>
                <div class="info-card">
                  <span class="info-icon">✅</span>
                  <div>
                    <div class="info-label">Status</div>
                    <div class="info-value">Rendered</div>
                  </div>
                </div>
                <div class="info-card">
                  <span class="info-icon">⚙️</span>
                  <div>
                    <div class="info-label">Engine</div>
                    <div class="info-value">tracespace v5</div>
                  </div>
                </div>
              </div>

              {/* PCB Canvas */}
              <div class="pcb-canvas">
                <div class="pcb-corner tl" />
                <div class="pcb-corner tr" />
                <div class="pcb-corner bl" />
                <div class="pcb-corner br" />
                <div
                  class="pcb-canvas-inner"
                  dangerouslySetInnerHTML={{
                    __html: state.activeView === 'top' ? state.topSvg : state.bottomSvg,
                  }}
                />
                <div class="view-pill">{state.activeView === 'top' ? 'TOP' : 'BOTTOM'} VIEW</div>
              </div>
            </div>
          )}
        </main>

        <footer class="footer">
          Powered by <a href="https://github.com/tracespace/tracespace" target="_blank" rel="noopener">tracespace</a>
          &nbsp;·&nbsp; Gerber format rendering in the browser
        </footer>
      </div>
    </>
  )
}
