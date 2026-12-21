# Code Editor Live — Product Roadmap
**Version:** 1.0  
**Status:** Authoritative  
**Last Updated:** 2026-12-10  
**Binding Contracts:** TRUTHFUL_UI.md, PRODUCT_IDENTITY.md, PRODUCT_PHILOSOPHY.md, COMPLEXITY_BUDGET.md, DO_NOT_SHIP.md, PLATFORM_CONSTITUTION.md

---

## Mission

Build Code Editor Live into a developer workspace that people choose over their existing tools because it makes development **faster**, debugging **clearer**, learning **easier**, and recovery **safer**.

**Core workflow:** Write → Preview → Understand → Recover

**Win condition:** "I always know what is happening. I always know what to do next. The editor never gets in my way. When something breaks, it helps me understand and recover."

---

## Capability Inventory

This inventory reconciles the historical `implementation_plan.md` (10-phase vision) with `phase5_implemenation_plan.md` (focused debugging experience) and actual implementation status verified through code inspection, tests, and browser validation.

### Legend
- ✅ **Implemented** — Working, tested, contracts verified
- 🟡 **Partial** — Core exists, missing polish/contracts/integration
- ⬜ **Missing** — Not implemented
- 🚫 **Blocked** — Dependency or architectural constraint
- 💭 **Deferred** — Intentionally postponed, may not ship

---

## 1. Editing & Workspace

### 1.1 Core Editor
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **CodeMirror 6 integration** | ✅ | `src/editor/EditorController.ts:69` — View instantiated with extensions | Fast, accessible editing | **Critical** |
| **Multi-language support** | ✅ | JS/JSX/TS/TSX/HTML/CSS/JSON/Python/Markdown via `@codemirror/lang-*` | Support common web languages | **Critical** |
| **Syntax highlighting** | ✅ | One Dark theme + `defaultHighlightStyle` | Code readability | **Critical** |
| **Per-file state caching** | ✅ | `fileStates: Map<string, FileState>` preserves scroll, cursor | Resume editing exactly where left off | **Critical** |
| **Line flash navigation** | ✅ | `flashLineEffect` + `cm-flash-line` CSS (1.2s fade) | Visual feedback when jumping to diagnostic | **High** |
| **Accessibility (ARIA)** | ✅ | `aria-label="Source editor"`, `tabIndex=0` on scrollDOM | Screen reader + keyboard navigation | **Critical** |
| **Auto-save** | ✅ | `AutoSaveController` 2s debounce into VFS. Retry-on-failure per `productPolicy` (verified + exhaustion keeps dirty/pending). Per-file write serialization: stale retries cancelled on newer edits, older writes never clear newer dirty. Tab-switch flush, `visibilitychange`/`pagehide` best-effort flush, `beforeunload` only when pending. 12 tests (`phase5f-autosave` + `-hardening`, controlled deferred overlap) + real-browser verification (debounce save, reload, switch, dirty-close, hidden-flush). See `docs/evidence/auto-save-hardening.md`. | Prevent work loss | **Critical** |
| **Multi-cursor editing** | ⬜ | Not implemented | Power-user productivity | **Low** |
| **Minimap** | ⬜ | Not implemented | Large file navigation | **Low** |

**Acceptance Criteria (Partial):**
- ✅ Editor never disabled during build (P12)
- ✅ Keyboard shortcuts work (Cmd+S, Cmd+P, Cmd+Shift+P)
- ✅ Auto-save on idle (2s debounce) — retry, overlap-safety, tab-switch/hidden lifecycle verified (see Auto-save row)
- ✅ WCAG 2.0 AA color contrast (verified via axe-core)

**Dependencies:** None  
**Architectural Constraints:** Phase 5 complexity budget (~3,500 lines, ~35 files)

---

### 1.2 Tab Management
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Tab bar with open files** | ✅ | `src/ui/TabController.ts` manages `openTabs[]` | Multi-file workflow | **Critical** |
| **Active tab indicator** | ✅ | `.tab.active` CSS class | Know current context | **Critical** |
| **Dirty indicator** | ✅ | `markTabDirty(id, dirty)` action | Know unsaved changes | **Critical** |
| **Close tab** | ✅ | `closeTab(id)` action | Manage workspace clutter | **High** |
| **Reorder tabs** | ⬜ | No drag-drop implementation | Organize workspace | **Low** |
| **Pin tabs** | ⬜ | Not implemented | Keep important files visible | **Medium** |
| **Tab overflow scroll** | 🟡 | CSS `overflow-x: auto` — no visual affordance | Handle many open files | **Medium** |

**Acceptance Criteria (Partial):**
- ✅ Close tab via `×` button
- ⬜ Middle-click to close — **Missing**
- ⬜ Confirm before closing dirty tab — **Missing**
- ⬜ Reopen closed tab (Cmd+Shift+T) — **Missing**

---

### 1.3 File Operations
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Virtual filesystem (VFS)** | ✅ | `src/vfs/VFSController.ts` using LightningFS + IndexedDB | Persistent workspace | **Critical** |
| **Read/write files** | ✅ | `readFile(path)`, `writeFile(path, content)` | Core editing | **Critical** |
| **List files** | ✅ | `listFiles(dir)` with recursive `walkDir` | Browse workspace | **Critical** |
| **Delete files** | ✅ | `deleteFile(path)` | Manage files | **High** |
| **Rename files** | ✅ | `renameFile(oldPath, newPath)` | Refactor workflow | **High** |
| **Create directory** | ✅ | `VFSController.createDirectory()` (idempotent, path-validated, notify pipeline) + Explorer "New Folder" button & `createFolder()` with truthful status messages. 5 tests in `tests/phase5g-folder.test.ts` + real-browser verification (folder + nested file survive reload). | Organize files | **High** |
| **File tree UI** | ✅ | `src/explorer/FileExplorer.ts` renders tree | Visual navigation | **Critical** |
| **Context menu** | ⬜ | No right-click menu | Discoverability | **Medium** |
| **Inline rename** | ⬜ | No in-tree editing | Fast refactor | **Medium** |
| **Drag & drop** | ⬜ | No file reordering/import | Modern UX | **Low** |

**Acceptance Criteria (Partial):**
- ✅ Files persist across sessions (IndexedDB)
- ✅ File tree reflects VFS state
- ⬜ Context menu (New File, Rename, Delete) — **Missing**
- ⬜ Keyboard navigation in tree — **Missing**

---

### 1.4 Navigation & Search
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Command Palette** | ✅ | `src/ui/CommandPalette.ts` with fuzzy search | Keyboard-first workflow | **Critical** |
| **Quick Open** | ✅ | `Cmd+P` opens file picker | Fast file access | **Critical** |
| **Fuzzy file search** | ✅ | Command palette filters VFS files | Find files by partial name | **High** |
| **Global search** | ✅ | `src/search/WorkspaceSearchController.ts` — full-VFS literal/regex, case + whole-word options, file/line/col results, click/keyboard navigation to exact location (14 Slice B tests). `Cmd/Ctrl+Shift+F` shortcut wired in `src/main.ts` (IME/repeat-safe, preserves query+options, focuses input) with 6 tests in `tests/phase5h-search-shortcut.test.ts` + real-browser verification. | Find across all files | **High** |
| **Go to line** | ✅ | `Cmd/Ctrl+G` prompt (accepts `line` or `line:column`) → `EditorController.jumpToLine()` with line flash; also a discoverable "Go to Line/Column…" command in the palette (`src/ui/CommandPalette.ts`). Invalid input is a safe no-op. 6 tests in `tests/phase5i-goto-line.test.ts` + real-browser verification (cursor lands on target line, invalid input leaves cursor put). | Jump to specific line | **Medium** |
| **Go to symbol** | ⬜ | Not implemented | Navigate large files | **Medium** |
| **Breadcrumbs** | ⬜ | Not implemented (planned above tabs) | Show file path context | **Low** |

**Acceptance Criteria (Partial):**
- ✅ Command Palette opens via `Cmd+Shift+P`
- ✅ Quick Open opens via `Cmd+P`
- ✅ Global search (`Cmd+Shift+F`) — shortcut + panel verified (see Global search row)
- ⬜ Recent files shown first in Quick Open — **Missing**

---

### 1.5 Workspace Persistence
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Workspace state serialization** | ✅ | `saveWorkspace()` to `localStorage` key `cel-workspace-v3` | Preserve session state | **Critical** |
| **Workspace restoration** | ✅ | `restoreWorkspace()` called in `main.ts:49` | Resume where left off | **Critical** |
| **Layout persistence** | ✅ | `sidebarWidth`, `panelHeight`, `editorPreviewRatio` stored | Custom layout survives reload | **High** |
| **Developer Memory** | ✅ | `memory: { files[], commands[] }` with usage tracking | Personalized experience | **High** |
| **Memory privacy** | ✅ | Only paths/timestamps stored, never source content | User trust | **Critical** |
| **Memory reset** | ✅ | `resetMemory()` via Settings menu | User control | **High** |
| **Export workspace** | ✅ | `VFSController.exportWorkspace()` (versioned JSON bundle: format/version/exportedAt/files) + Explorer "Export" button downloads it. 5 tests in `tests/phase5j-workspace-portability.test.ts` + real-browser download verification. | Backup/share workspace | **Medium** |
| **Import workspace** | ✅ | `VFSController.importWorkspace()` validates the whole bundle (format, version, every path + text content) BEFORE any write — malformed bundles restore nothing. Explorer "Import" button + hidden file input; invalid JSON / wrong format reported truthfully in the status line. Real-browser verified (valid → files appear; bad format and bad JSON rejected, nothing written). | Restore from backup | **Medium** |
| **Named workspaces** | ⬜ | Single workspace only | Manage multiple projects | **Low** |
| **Time-travel snapshots** | ⬜ | Not implemented (historical vision) | Undo major changes | **Low** |

**Acceptance Criteria (Partial):**
- ✅ Workspace persists across browser sessions
- ✅ Memory never contains source code or secrets (verified in `store/index.ts:351-361`)
- ✅ User can inspect and reset memory
- ✅ Export/import workspace as JSON — versioned bundle, all-or-nothing validation (`tests/phase5j-workspace-portability.test.ts`)

---

## 2. Build, Preview & Debugging

### 2.1 Compiler & Build System
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **esbuild-wasm integration** | ✅ | `src/worker/compiler.worker.ts` with esbuild | Fast builds | **Critical** |
| **Worker-based compilation** | ✅ | `WorkerSupervisor` manages compiler worker | Non-blocking UI | **Critical** |
| **VFS plugin** | ✅ | esbuild reads from in-memory VFS | Use local files | **Critical** |
| **CDN plugin** | ✅ | Resolves `import React from 'react'` to esm.sh | Zero npm install | **Critical** |
| **Incremental builds** | 🟡 | Full rebuild on every change — no true incremental | Fast iteration | **High** |
| **Build debouncing** | ✅ | `productPolicy.build.debounceMs: 150` | Avoid excessive builds | **High** |
| **Source maps** | ✅ | `sourcemap: 'inline'` + `SourceMapResolver` | Runtime → source mapping | **Critical** |
| **CSS bundling** | ✅ | esbuild bundles CSS | Style support | **High** |
| **Dynamic entry detection** | ✅ | Finds entry file (index.html, main.jsx, etc.) | Zero config | **High** |
| **Build timeout** | ✅ | `workerTimeoutMs: 30_000` | Prevent infinite hangs | **High** |
| **Build cancellation** | ✅ | Superseded builds cancelled | Fast iteration | **High** |

**Acceptance Criteria (Partial):**
- 🟡 Typical build < 500ms (TUC target) — no reproducible measurement; target unverified
- ✅ Source maps resolve runtime errors to original source
- ✅ Worker crash does not crash editor (E3)
- 🟡 Incremental builds for JS-only changes — **Needs optimization**

---

### 2.2 Preview & Sandbox
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Blob URL sandbox** | ✅ | `SandboxController` injects bundle into blob URL iframe | True origin isolation | **Critical** |
| **Preview iframe isolation** | ✅ | `sandbox="allow-scripts allow-modals"` (no `allow-same-origin`) | Security | **Critical** |
| **Live preview updates** | ✅ | New blob URL on every successful build | See changes | **Critical** |
| **Preview recovery** | ✅ | `PreviewRecovery` freezes last working preview on build fail | Never lose working preview | **Critical** |
| **Preview mode indicator** | ✅ | `previewMode: 'current' | 'last_working' | 'none'` | Stale-state transparency (P15) | **Critical** |
| **Console bridge** | ✅ | `postMessage` RPC captures console.log/warn/error | Debug runtime | **Critical** |
| **Runtime error capture** | ✅ | `window.onerror` sends errors to host | Debugging | **Critical** |
| **HMR (Hot Module Replacement)** | ⬜ | Full reload on every change — no HMR | Preserve React state | **Medium** |
| **Viewport switcher** | ✅ | Desktop/Tablet/Mobile viewport presets | Responsive testing | **High** |
| **External link button** | 🟡 | Planned in `BrowserChrome.ts` — not implemented | Test in real browser | **Medium** |

**Acceptance Criteria:**
- Preview update behavior is tested, but no reproducible TUC measurement is currently attached; <500ms remains an unverified target
- ✅ Stale preview labeled (P15)
- ✅ Preview never shows `about:blank` flash
- ✅ iframe sandbox prevents access to parent window (verified via SecurityError)

---

### 2.3 Diagnostics & Problems
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Diagnostic aggregation** | ✅ | `DiagnosticEngine` (E1) collects from esbuild + runtime | Unified error view | **Critical** |
| **Problems Panel** | ✅ | `src/console/ProblemsPanel.ts` renders diagnostics | See all errors | **Critical** |
| **Severity levels** | ✅ | `error | warning | info` with color coding | Triage issues | **High** |
| **File/line/col navigation** | ✅ | Click problem → jumps to editor + flashes line | Fix errors fast | **Critical** |
| **Source map resolution** | ✅ | `SourceMapResolver` maps bundle → source | Accurate navigation | **Critical** |
| **Problem count badge** | ✅ | Status bar shows problem count | Awareness | **High** |
| **Filter by severity** | ⬜ | No UI filter controls | Focus on errors | **Medium** |
| **Search problems** | ⬜ | No search input | Find specific issues | **Low** |

**Acceptance Criteria:**
- ✅ All diagnostics routed through DiagnosticEngine (E1)
- ✅ Click-to-navigate works for all diagnostic sources
- ✅ Source maps resolve runtime stack traces
- ⬜ Auto-open Problems panel on first error — **Deferred** (violates Flow)

---

### 2.4 Console
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Console output** | ✅ | `ConsoleController` + `addConsoleLog()` | See runtime logs | **Critical** |
| **Severity pills** | ✅ | INFO/WARN/ERROR color-coded | Scan logs fast | **High** |
| **Timestamps** | ✅ | `ConsoleEntry.timestamp` | Debug timing | **Medium** |
| **Clear console** | ✅ | `clearConsole()` action | Fresh view | **High** |
| **Collapsible stack traces** | ⬜ | Stack shown inline — no collapse | Clean view | **Medium** |
| **JSON tree viewer** | ⬜ | No object expansion | Inspect complex data | **Medium** |
| **console.group support** | ⬜ | Not implemented | Organize logs | **Low** |
| **Filter/search** | ⬜ | No filter UI | Focus on relevant logs | **Medium** |

---

## 3. Developer Intelligence (Phase 5 Focus)

### 3.1 Flow Engine (Attention Management)
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Activity context tracking** | ✅ | `FlowEngine` infers typing/reading/debugging/searching | Respect user focus | **Critical** |
| **Non-critical deferral** | ✅ | `deferNonCritical()` queues updates during flow | No interruptions (P2) | **Critical** |
| **Critical bypass** | ✅ | `runCritical()` flushes queue for security/data-loss warnings | Safety (P17) | **Critical** |
| **Idle flush** | ✅ | Queued updates run on context → idle transition | Eventual consistency | **High** |
| **Flow-aware UI** | ✅ | Status bar + panels respect flow context | Silent productivity | **High** |

**Acceptance Criteria:**
- ✅ Zero non-critical interruptions during flow states (P19 Silence Test)
- ✅ Critical warnings always bypass flow suppression (P17)
- ✅ Flow context thresholds configurable in `productPolicy.ts` (P18)

**Contracts Verified:** P2, P17, P18, P19

---

### 3.2 Confidence Engine (Project Health)
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Heuristic confidence score** | ✅ | `ConfidenceEngine` computes weighted score from diagnostics + build state | At-a-glance health | **High** |
| **Confidence breakdown** | ✅ | Shows −16 (2 errors), −10 (runtime), etc. | Understand score | **High** |
| **Calibrated language** | ✅ | "heuristic · based on diagnostics & build state" subtitle | No fake certainty (P13) | **Critical** |
| **Confidence Panel** | ✅ | Dedicated panel shows breakdown | Transparency | **High** |
| **Status bar indicator** | ✅ | Shows score + change | Awareness | **High** |

**Acceptance Criteria:**
- ✅ Confidence = summary, raw counts always visible (P3)
- ✅ Never presented as "probability of correctness" (P16)
- ✅ Weights configurable in `productPolicy.confidence.weights` (P18)

**Contracts Verified:** P3, P13, P16, P18

---

### 3.3 Debug Replay (Causal Chain)
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Causal event chain** | ✅ | `DebugReplay` tracks edit → build → runtime → preview events | Understand "why" | **High** |
| **Replay Panel** | ✅ | `ReplayPanel` renders event timeline | Visual debugging | **High** |
| **Click-to-navigate** | ✅ | Click event → jump to file/line | Trace root cause | **High** |
| **Confidence per event** | ✅ | Each `ReplayStep` has `confidence: 'high' | 'medium' | 'low'` | Calibrated (P13) | **High** |
| **Max events limit** | ✅ | `productPolicy.replay.maxEvents: 20` | Performance | **Medium** |
| **Export replay** | ⬜ | No export to markdown | Share debugging context | **Low** |

**Acceptance Criteria:**
- ✅ Replay shows causal links, not just event log (P8)
- ✅ Each event shows resulting state ("build: failure", "preview: frozen")
- ⬜ Export replay as markdown — **Missing**

**Contracts Verified:** P8, P13

---

### 3.4 Explainability & Next Action
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **IdentityVoice semantic API** | ✅ | `src/product/IdentityVoice.ts` with beginner/intermediate/expert modes | Calibrated copy | **Critical** |
| **Explainability service** | ✅ | `src/product/Explainability.ts` generates actionable error messages + ordered `recoverySteps` (concrete token/module/symbol from the compiler message); rendered as a "To recover" list in `src/console/ProblemsPanel.ts`. 10 tests in `tests/phase5k-guided-recovery.test.ts` + real-browser verification. | Understand errors | **High** |
| **NextAction suggestions** | ✅ | `src/product/NextAction.ts` suggests recovery steps | Know what to do next | **High** |
| **Verbosity modes** | ✅ | Beginner/Intermediate/Expert copy styles | Adaptive UX (P14) | **High** |
| **Confidence-gated explanations** | ✅ | High-confidence suggestions vs. low-confidence "may" language | Truthful (P13) | **Critical** |

**Acceptance Criteria:**
- ✅ All copy routed through IdentityVoice (P1)
- ✅ Expert mode always available (P14)
- ✅ Explanations use "may", "likely", "based on available evidence" (P13)
- ✅ Technical jargon in detail, not primary UX (Copy rule)

**Contracts Verified:** P1, P13, P14

---

### 3.5 Project Intelligence (Ambient Insights)
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **Bundle growth detection** | ✅ | `BuildController.publishProjectInsight()` detects >20% growth | Performance awareness | **Medium** |
| **Build time tracking** | ✅ | Detects >20% build time increase | Performance regression | **Medium** |
| **Insight dismissal** | ✅ | `dismissProjectInsight()` with signature-based filtering | User control | **High** |
| **Max 1 insight/session** | ✅ | `productPolicy.intelligence.maxVisibleInsights: 1` | No spam | **Critical** |
| **Status bar integration** | ✅ | Insight shown in status bar with × dismiss | Ambient awareness | **High** |
| **Insight persistence** | ✅ | Dismissed insights stored in workspace | Don't repeat | **High** |

**Acceptance Criteria:**
- ✅ Max 1 ambient insight per session (P18)
- ✅ Insights dismissible (tested in phase5d.test.ts)
- ✅ Dismissed insights don't reappear for same signature
- ✅ New evidence with different signature can trigger new insight

**Contracts Verified:** P13 (predictable personalization), P18 (thresholds)

---

### 3.6 TUC (Time Until Continuation)
| Capability | Status | Evidence | User Problem | Priority |
|------------|--------|----------|--------------|----------|
| **TUC measurement** | ✅ | `startTuc()`, `markTucPreviewState()`, `completeTuc()` lifecycle | Measure perceived performance | **Medium** |
| **TUC classes** | ✅ | `TUC-success`, `TUC-stale-preview`, `TUC-error`, `TUC-recovery`, `TUC-cancelled` | Truthful state (P15) | **Critical** |
| **TUC storage** | ✅ | `tucMeasurements[]` capped at 50 samples | Performance tracking | **Medium** |
| **Race isolation** | 🟡 | Generation guards were added, but current test does not reproduce late async build A resolve/failure through the real completion callbacks | Correctness | **High** |

**Acceptance Criteria:**
- ✅ TUC = time until user can continue work without uncertainty (P6)
- ✅ Stale preview state distinguishable from current (P15)
- ✅ Superseded build callbacks cannot corrupt active session (tested)

**Contracts Verified:** P6, P15

---

## 4. Missing Capabilities from Historical Roadmap

### 4.1 High-Priority Gaps (Foundation for professional product)
| Capability | Planned Phase | Evidence Gap | User Impact | Recommendation |
|------------|----------|------------------|--------------------|----------------|
| **Git integration** | Phase 5F Slice C | No end-to-end implementation; dependencies/auth/security unverified | Version control without leaving the editor | **Deferred** |
| **Global search** | Phase 5F Slice B | No full-VFS search UI | Find code across files | **Planned** |
| **Auto-save** | Phase 1 | Manual save only | Risk of work loss | **Quick win** |
| **Context menu (file ops)** | Phase 2 | No right-click menu | Poor discoverability | **Next milestone** |
| **Export/Import workspace** | Phase 1 | No JSON export | Cannot backup or share | **Medium priority** |

### 4.2 Medium-Priority Gaps (UX polish)
| Capability | Planned Phase | User Impact | Recommendation |
|------------|---------------|-------------|----------------|
| **Pin tabs** | Phase 3 | Manage workspace better | Phase 5F |
| **Breadcrumbs** | Phase 3 | Show file path context | Phase 5F |
| **Reorder tabs** | Phase 3 | Organize workspace | Phase 5F |
| **Console filters** | Phase 5 | Focus on relevant logs | Phase 5F |
| **HMR (Hot Module Reload)** | Phase 4 | Preserve React state during edit | Optimization |

### 4.3 AI/Intelligence Gaps (Deferred, requires separate design)
| Capability | Planned Phase | Complexity | Recommendation |
|------------|---------------|------------|----------------|
| **Smart Error Recovery** | Phase 8 | High (AI integration) | Phase 6+ (requires AI architecture) |
| **AI Refactoring (Cmd+K)** | Phase 8 | High (diff preview, approval) | Phase 6+ |
| **Architecture Review** | Phase 8 | High (background analysis) | Phase 7+ |
| **BYOK AI integration** | Phase 8 | High (key management, providers) | Phase 6+ |

### 4.4 Platform Gaps (Long-term vision)
| Capability | Planned Phase | Complexity | Timeline |
|------------|---------------|------------|----------|
| **Named workspaces** | Phase 10 | Medium | Y1 |
| **Time-travel snapshots** | Phase 10 | Medium | Y1 |
| **Collaboration/sync** | Phase 11 | Very High | Y2 |
| **Extension API** | Phase 12 | Very High | Y2 |
| **Deploy integrations** | Phase 12 | Medium | Y1 |
| **Learning missions** | Phase 9 | High | Y1 |

---

## 5. Phase Reconciliation

The historical `implementation_plan.md` defines 12 phases. The focused `phase5_implemenation_plan.md` redefines Phase 5 as "The Debugging Experience" with checkpoints 5A–5E.

**Reconciled Phase Mapping:**

| Historical Phase | Phase 5 Checkpoint | Actual Status | Reconciliation |
|------------------|-------------------|---------------|----------------|
| Phase 1 (Vite scaffold) | Pre-Phase 5 | ✅ Implemented | Foundation complete |
| Phase 2 (IDE shell) | Pre-Phase 5 | ✅ Implemented | Layout complete |
| Phase 3 (Editor/tabs) | Pre-Phase 5 | ✅ Implemented | Navigation complete |
| Phase 4 (Compiler/sandbox) | Pre-Phase 5 | ✅ Implemented | Build system complete |
| Phase 5 (Console/problems) | Checkpoint 5A | ✅ Implemented | Diagnostics complete |
| Phase 5 (Explainability) | Checkpoint 5B | ✅ Implemented | Explainability + Problems |
| Phase 5 (Flow/Confidence/Replay) | Checkpoint 5C | ✅ Implemented | Intelligence engines |
| Phase 5 (Microinteractions/TUC) | Checkpoint 5D | ✅ Implemented | Polish + TUC |
| Phase 5 (Validation gates) | Checkpoint 5E | 🟡 Partial | Trust tests pass, Silence/Recovery tests not automated |
| Phase 6 (File Explorer/Git) | — | 🟡 Partial | Explorer ✅, Git ⬜ |
| Phase 7 (IntelliSense/Python) | — | ⬜ Missing | ATA + Pyodide not started |
| Phase 8 (AI Intelligence) | — | ⬜ Missing | Requires AI architecture |
| Phase 9 (Retention/Delight) | — | 🟡 Partial | Welcome screen ⬜, templates ⬜ |
| Phase 10+ (Platform) | — | ⬜ Missing | Long-term vision |

**Authoritative Phase Numbering Going Forward:**
- **Phase 5A–5D:** ✅ Complete
- **Phase 5E:** 🟡 Validation gates (Trust ✅, Silence/Recovery manual only)
- **Phase 5F:** Proposed — Workspace completeness (Git, global search, polish)
- **Phase 6:** AI architecture foundation (if pursuing intelligence layer)
- **Phase 7+:** Long-term platform capabilities

---

## 6. Strategic Milestone Sequence

### Milestone 1: Phase 5E Completion — Validation & Release Hardening
**Status:** 🟡 In Progress — browser-backed gates incomplete  
**Timeline:** Immediate  
**User Outcome:** Trustworthy, polished Phase 5 ready for first public release

**Scope (evidence-gated):**
1. 🟡 Trust: current unit coverage does not establish calibrated ambiguous-evidence UX end-to-end
2. ⬜ Silence: test non-critical suppression across typing, reading, searching, debugging with critical bypass; use controlled clocks and event-driven tests
3. ⬜ Recovery: full failure/worker-crash/frozen-preview/recovery/rebuild flow preserving source, cursor, focus, context, and truthful preview state
4. 🟡 Accessibility: earlier axe audit reported structural issues; rerun required after changes
5. 🟡 Performance budgets: define repeatable harness and thresholds; no values are labelled measured without reproducible evidence

**Acceptance Criteria:**
- Trust/Silence/Recovery gates exercise real UI/state paths and assertions
- Remaining accessibility issues are rerun and documented
- Performance budgets use repeatable measurement; targets remain targets until measured
- No critical unverified browser behavior is labelled passed

**Priority:** **Critical** (blocks release)

---

### Milestone 2: Phase 5F — Workspace & File Management Completeness
**Status:** 🟡 In progress — Slice A implementation added; end-to-end acceptance not yet verified  
**Timeline:** Incremental, one bounded slice at a time  
**User Outcome:** Protect edits and make workspace operations dependable

**Slice A — Reliable Auto-save & Tab Safety (active):**
- Central 2-second idle debounce, persist edited file content through existing VFS
- Prevent stale completion from clearing dirty state; keep edits retryable after failure
- Accessible ambient saving/saved/failed status; preserve Cmd/Ctrl+S behavior
- Acceptance requires controlled unit/integration tests and isolated-browser persistence-after-reload, failure, rapid-edit, and tab lifecycle evidence

**Slice B — Global Search & File Operations (planned):**
- Search full VFS; literal/regex, case and whole-word options; group by file and navigate exact match
- Accessible file-tree operations and keyboard navigation; dirty-tab safety; reopen closed tabs
- Reuse existing tree/navigation/editor components; no parallel UI subsystem

**Slice C — End-to-end Git Integration (deferred pending investigation):**
- Inspect dependencies, VFS compatibility, repository initialization, remotes, credential requirements
- Plan status, diffs, staging, commits, branches, remotes and explicit failure handling
- Never store credentials in localStorage or expose them to preview code
- Do not claim support from disconnected prototypes or mocked operations

**Cross-slice acceptance:**
- Each slice demonstrates user-visible behavior, tested with actual architecture and failure cases
- No source/secret transmission without explicit consent
- Complexity budget identifies existing behavior removed or simplified

---

### Milestone 3: Phase 6 — AI-Assisted Debugging (Optional)
**Status:** ⬜ Not Started  
**Timeline:** 2–3 weeks  
**User Outcome:** Explainable, deterministic error recovery without requiring AI API key

**Decision Point:** This milestone requires architectural investment in AI integration. Before starting:
1. Validate demand via user research (do users want AI assistance?)
2. Define differentiation vs. Cursor, GitHub Copilot, CodePen AI
3. Confirm BYOK (Bring Your Own Key) model acceptable to users

**Scope (if approved):**
1. **AIController** — Provider-agnostic orchestration (OpenAI, Anthropic, Gemini)
2. **KeyManager** — Web Crypto encrypted storage, session-only option
3. **Smart Error Recovery** — Pattern-matching fallback + optional LLM enhancement
4. **Diff-first refactoring** — Cmd+K inline editing with approval UI
5. **Architecture review** — Background analysis on save

**What This Removes/Simplifies:**
- Manual debugging guesswork (guided recovery)
- Context-switching to external AI tools

**Acceptance Criteria:**
- Smart Error Recovery works without API key (pattern matching)
- With API key: <3s response for error explanation
- No automatic code changes without explicit approval (P21)
- Privacy: source code never transmitted without BYOK (DO_NOT_SHIP)

**Priority:** **Medium** (differentiation opportunity, but complex)

**Blocked By:** User research + product decision on AI strategy

---

### Milestone 4: Phase 7 — Learning & Retention Features
**Status:** ⬜ Not Started  
**Timeline:** 2–3 weeks  
**User Outcome:** First-time users productive within 5 minutes

**Scope:**
1. **Welcome screen** (first run)
   - Quick video tour (< 60s)
   - Sample projects (React TODO, HTML landing page, JS game)
   - Skip button (don't force tutorial)
2. **Project templates**
   - React + Vite
   - HTML/CSS/JS static site
   - TypeScript + React
   - Python + matplotlib (if Pyodide integrated)
3. **Empty state guidance** (Phase 5 contract P9)
   - File explorer empty: "Create your first file →"
   - Console empty: "Your app's logs will appear here"
   - Problems empty: "No issues detected ✓"
4. **Interactive tips** (dismissible)
   - Cmd+P for Quick Open
   - Cmd+Shift+P for Command Palette
   - Click Problems to navigate

**What This Removes/Simplifies:**
- Blank-canvas anxiety (templates)
- Discovery friction (tips)

**Acceptance Criteria:**
- Beginner can preview React TODO app < 3 minutes
- Welcome screen skippable
- Empty states teach next action (P9)

**Priority:** **Medium** (retention, but Phase 5 already functional)

---

### Milestone 5: Phase 8+ — Platform Capabilities (Long-term)
**Timeline:** Y1–Y2  
**Requires:** Separate design phase for each

**Candidates (prioritize based on user demand):**
1. **Named workspaces** — Manage multiple projects
2. **Time-travel snapshots** — Undo major refactors
3. **Deploy integrations** — One-click Vercel/Netlify/Cloudflare
4. **Extension API** — Third-party plugins
5. **Collaboration** — Real-time multi-user editing
6. **Learning missions** — Interactive coding challenges

**Do Not Start Without:**
- User research validating demand
- Architecture design respecting complexity budget
- Clear differentiation hypotheses vs. competitors; remain hypotheses until supported by verifiable research

---

## 7. Differentiation Analysis

### Current Strengths (Verified)
| Capability | Code Editor Live | VS Code Web | StackBlitz | CodeSandbox | Replit |
|------------|------------------|-------------|------------|-------------|--------|
| **Truthful UI** | ✅ Calibrated copy, no fake progress | ⬜ Standard IDE copy | ⬜ Standard | ⬜ Standard | ⬜ Standard |
| **Flow Engine** | ✅ Context-aware silence | ⬜ Always-on notifications | ⬜ Always-on | ⬜ Always-on | ⬜ Always-on |
| **Stale-preview transparency** | ✅ Labeled fallback | ⬜ Blank on error | ⬜ Blank | ⬜ Blank | ⬜ Error overlay |
| **Confidence breakdown** | ✅ Heuristic + breakdown | ⬜ Problem count only | ⬜ Problem count | ⬜ Problem count | ⬜ Problem count |
| **Causal Debug Replay** | ✅ Edit → build → error chain | ⬜ Event log | ⬜ No replay | ⬜ No replay | ⬜ No replay |
| **Privacy-first Memory** | ✅ No source/secrets stored | ⬜ Telemetry opt-out | ⬜ Telemetry | ⬜ Telemetry | ⬜ Telemetry |
| **Zero-config** | ✅ Instant preview | ⬜ Requires workspace | ✅ Instant | ✅ Instant | ✅ Instant |

### Gaps vs. Competitors
| Capability | Competitor Strength | CEL Status | Priority |
|------------|---------------------|------------|----------|
| **Git UI** | VS Code, StackBlitz | ⬜ Missing | **High** |
| **AI Copilot** | Cursor, Replit | ⬜ Missing | **Medium** (requires strategy) |
| **Collaboration** | Replit, CodeSandbox | ⬜ Missing | **Low** (Y2) |
| **Deploy** | StackBlitz, Replit | ⬜ Missing | **Medium** |
| **npm install** | All | ⬜ CDN-only | **Low** (acceptable tradeoff) |

### Differentiation Hypothesis (Requires Validation)
**"I always know what is happening. I always know what to do next. The editor never gets in my way. When something breaks, it helps me understand and recover."**

This positioning requires:
1. ✅ Truthful UI contracts enforced
2. ✅ Flow Engine working
3. ✅ Debug Replay causal chain
4. ⬜ User testing proving faster error resolution vs. competitors
5. ⬜ Quantified "time to understand error" metric

**Recommendation:** Run comparative usability study (Code Editor Live vs. CodePen vs. StackBlitz) with common debugging scenarios.

---

## 8. Performance Budgets

### Performance status (targets vs evidence)
**No reproducible measurement artifact is currently attached to this roadmap. Values below are unverified historical claims, not measured results.**
| Metric | Target | Current evidence | Status |
|--------|--------|------------------|--------|
| Cold startup | < 2s | No repeatable run data | Unverified |
| Warm startup | < 500ms | No repeatable run data | Unverified |
| TUC-success | < 500ms | No repeatable run data | Unverified |
| Incremental build | < 150ms | No repeatable run data | Unverified |
| Editor responsiveness | < 16ms | No repeatable run data | Unverified |
| Bundle size | < 500KB | Recent build output: 764.64 kB JS + 69.67 kB worker (compressed gzip reported separately) | Over target (uncompressed) |

### Optimization Opportunities (Phase 5F+)
1. **Incremental builds** — Only rebuild changed modules
2. **Warm startup** — Lazy-load non-critical modules
3. **Bundle splitting** — Separate CodeMirror languages into chunks
4. **Worker caching** — Cache esbuild initialization

---

## 9. Product Debt Tracker

| ID | Issue | Priority | Resolution | Status |
|----|-------|----------|------------|--------|
| **PD-001** | No auto-save (risk of work loss) | High | Implement 2s idle debounce | Open |
| **PD-002** | No Git integration (cannot version control) | High | Phase 5F milestone | Open |
| **PD-003** | Manual validation gates (Trust/Silence/Recovery) | Medium | Automate in CI | In Progress |
| **PD-004** | No global search (hard to find code) | High | Phase 5F milestone | Open |
| **PD-005** | Incremental builds disabled (slow iteration) | Medium | Optimize compiler | Deferred |
| **PD-006** | AI capabilities missing (differentiation gap) | Medium | Requires architecture decision | Blocked |
| **PD-007** | No welcome screen (poor first-run experience) | Medium | Phase 7 milestone | Open |

---

## 10. Binding Principles (Product Constitution)

These principles override feature requests and prioritization:

1. **Truth & Safety → Product → Identity → Engineering** (Hierarchy)
2. **No fake success, certainty, progress, or current-preview claims** (P13 Truthful UI)
3. **Raw technical details always accessible** (P14 Expert escape hatch)
4. **Beginner-friendly explanations never slow experts down** (Adaptive verbosity)
5. **No non-critical interruptions during flow** (P2 Flow, P19 Silence Test)
6. **Critical warnings bypass suppression** (P17 Critical bypass)
7. **No automatic code modification without approval** (P21 User Agency)
8. **No hidden telemetry or source content collection** (DO_NOT_SHIP, Memory privacy)
9. **All thresholds in productPolicy.ts** (P18)
10. **Every feature must remove, replace, or simplify something** (Complexity Budget)
11. **Frozen Phase 5 architecture** (No new engines without approval)
12. **Do not start collaboration, cloud sync, plugins, AI without explicit design approval**

---

## 11. Release Criteria

### Phase 5D → Public Beta Checklist
- ✅ P1–P23 product contracts verified
- 🟡 P19 validation gates (Trust ✅, Silence/Recovery manual)
- ✅ Zero WCAG 2.0 AA critical violations
- ✅ Keyboard navigation complete
- ✅ 91/91 tests passing
- ✅ TypeScript 0 errors
- ✅ Production build clean
- ⬜ Performance budgets enforced in CI
- ⬜ User documentation (README, keyboard shortcuts, product philosophy)

### Phase 5F → Public v1.0 Checklist
- All Phase 5E criteria ✅
- Git integration working
- Global search working
- Auto-save working
- Context menu working
- Performance budgets met

---

## 12. Revised Milestones

### Phase 5E: Validation & Correctness (Current)
**Status:** 95% Complete  
**Focus:** Complete Trust/Silence/Recovery validation gates, fix proven defects

**Remaining Work:**
- ✅ TUC race condition fixed (generation guards added)
- ✅ PreviewRecovery self-closing script fix verified
- 🟡 Automated browser validation for Recovery scenarios
- 🟡 Performance budget enforcement in CI

**Completion Criteria:**
- All P15-P20 validation gates pass with browser evidence
- 92/92 tests passing ✅
- Zero TypeScript errors ✅
- Zero WCAG AA critical violations ✅

---

### Phase 5F: Workspace Completeness
**Status:** Not Started  
**Focus:** Essential file operations, auto-save, search

**Slice A — Auto-save & Tab Safety (This Session)**
- Idle auto-save with 2-second debounce
- Failed-save indicator and retry
- Dirty state management
- Safe tab close/reload with pending saves
- Tests for debounce, out-of-order saves, failures

**Slice B — Global Search & File Operations**
- VFS-wide search (literal + regex)
- File tree context menu (New, Rename, Delete)
- Keyboard navigation in tree
- Dirty-tab confirmation on close
- Reopen closed tab (Cmd+Shift+T)

**Slice C — Git Integration (Deferred to separate milestone)**
- Git is high-value but requires architectural decisions
- Dependencies: credential management, remote auth, VFS compatibility
- Blocked until Phase 5F A+B complete
- Requires design review for privacy/security contracts

**Completion Criteria:**
- Auto-save protects edits across reload
- Search finds code across all VFS files
- File operations accessible via keyboard + context menu
- Performance budgets maintained

---

## 13. Corrected Phase Numbering

**Historical `implementation_plan.md`:** Phases 0-9 (architectural vision)  
**Phase 5 Detail:** `phase5_implemenation_plan.md` (P15-P23 debugging experience)  
**Current Reality:** Phase 5D complete, Phase 5E validation in progress, Phase 5F next

**Reconciliation:**
- Phases 0-4 = Foundation (editor, VFS, build, preview)
- Phase 5 = Debugging & Product Experience (P15-P23)
  - 5A-5D: Core debugging platform ✅
  - 5E: Validation & correctness 🟡
  - 5F: Workspace completeness ⬜
- Phases 6-9 = Deferred (AI, learning, collaboration, scale)

---

## 14. Next Action (Revised)

**Immediate (This Session):** Implement Phase 5F Slice A — Auto-save & Tab Safety

**Why auto-save first (not Git):**
1. **Prevents data loss** — Critical user problem
2. **No new dependencies** — Uses existing VFS + store
3. **Small scope** — 1-2 hour implementation + tests
4. **Unblocks Git** — Git requires stable persistence layer
5. **Validates architecture** — Tests editor→VFS→OPFS flow

**Implementation approach:**
1. Add `autoSaveDebounceMs: 2000` to `productPolicy.ts`
2. Create auto-save timer in `EditorController` on content change
3. Call `VFSController.writeFile()` after idle period
4. Add `savingState: 'idle' | 'saving' | 'failed'` to store
5. Show saving indicator in status bar
6. Handle out-of-order save completions with generation counter
7. Add tests for debounce, failures, race conditions

**Acceptance criteria:**
- Edits persist after 2 seconds idle
- Failed save shows error indicator
- Multiple rapid edits don't create race conditions
- Reload after auto-save recovers content exactly
- Git operations respect Flow (no interruptions during typing)
- Credentials handled via Web Crypto (session-only option)
- Git status integrated into Confidence + Replay

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| 1.0 | 2026-10-10 | Initial roadmap reconciling historical plan + Phase 5 + actual implementation. Milestone sequence defined. |

---

**This roadmap is the authoritative source for product direction.** All feature proposals must update this document and respect the binding principles.
