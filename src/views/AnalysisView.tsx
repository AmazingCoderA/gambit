import {
  ArrowLeftToLine,
  ArrowRightToLine,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardCopy,
  Cpu,
  Download,
  FileText,
  FlipVertical2,
  Gauge,
  Lightbulb,
  ListChecks,
  Play,
  ScanSearch,
  Square as SquareIcon,
  StopCircle,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board, type MoveTarget, type PromotionPiece } from '../components/Board';
import { EngineLines } from '../components/EngineLines';
import { EvalBar } from '../components/EvalBar';
import { EvalGraph } from '../components/EvalGraph';
import { Modal } from '../components/Modal';
import { MoveList } from '../components/MoveList';
import { useToast } from '../components/Toast';
import {
  QUALITY_META,
  QUALITY_ORDER,
  bestMoveSan,
  classifyMove,
  emptyCounts,
  formatEvalNumber,
  winProbabilityWhite,
  winProbabilityWhiteOfFen,
  type AnalysisReport,
  type MoveQuality,
} from '../lib/analysis';
import {
  START_FEN,
  buildPgn,
  findKingSquare,
  moveToUci,
  parsePgnInput,
  parseUci,
  pieceImage,
  pvToSan,
  turnOfFen,
  validateFenInput,
  type Move,
} from '../lib/chessUtils';
import { SAMPLE_PGN } from '../lib/constants';
import { analysisEngine, type AnalyzeHandle } from '../lib/engine';
import { useNavigation, useSettings } from '../lib/settingsContext';
import type { AnalysisImport, BoardArrow, BoardMark, EngineEvaluation } from '../types';

interface AnalysisNode {
  fen: string;
  san?: string;
  color?: Color;
  from?: Square;
  to?: Square;
  uci?: string;
  captured?: PieceSymbol;
  piece?: PieceSymbol;
  promotion?: string;
}

interface GameInfo {
  white: string;
  black: string;
  event: string;
  date: string;
  result: string;
}

interface AnalysisViewProps {
  active: boolean;
  initialImport: AnalysisImport | null;
}

type AnalysisStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'error';

const LINE_COLORS = ['var(--lime)', 'var(--teal-soft)', 'var(--amber)'];
const GREEN = 'var(--lime)';
const AMBER = '#ffcf6b';

function moveFromNode(node: AnalysisNode): Move | null {
  if (!node.san || !node.color || !node.from || !node.to || !node.piece) return null;
  return {
    from: node.from,
    to: node.to,
    promotion: node.promotion,
    color: node.color,
    captured: node.captured,
    piece: node.piece,
    san: node.san,
  } as unknown as Move;
}

function downloadText(filename: string, text: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function qualityDescription(quality: MoveQuality): string {
  switch (quality) {
    case 'brilliant':
      return 'Жертва, которая сохраняет лучшую оценку позиции.';
    case 'best':
      return 'Stockfish тоже выбрал этот ход.';
    case 'excellent':
      return 'Почти безупречно: потеря ожидаемого результата меньше 2%.';
    case 'good':
      return 'Надёжный ход, хотя движок видел чуть более точное продолжение.';
    case 'inaccuracy':
      return 'Позиция остаётся игровой, но точность потеряна — соперник получил шанс.';
    case 'mistake':
      return 'Существенная потеря темпа или материала.';
    case 'blunder':
      return 'Резкое ухудшение позиции — именно такие ходы решают партии.';
  }
}

function pieFraction(winPct: number): string {
  return `${Math.round(Math.max(0, Math.min(100, winPct)))}%`;
}

export function AnalysisView({ active, initialImport }: AnalysisViewProps) {
  const { settings } = useSettings();
  const { navigate } = useNavigation();
  const toast = useToast();

  const [nodes, setNodes] = useState<AnalysisNode[]>([]);
  const [cursor, setCursor] = useState(0);
  const [orientation, setOrientation] = useState<Color>('w');
  const [gameInfo, setGameInfo] = useState<GameInfo | null>(null);

  const [liveEval, setLiveEval] = useState<EngineEvaluation | null>(null);
  const [liveFen, setLiveFen] = useState<string | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [selectedLine, setSelectedLine] = useState<number | null>(null);

  const [report, setReport] = useState<AnalysisReport | null>(null);
  const [analysisStatus, setAnalysisStatus] = useState<AnalysisStatus>('idle');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importTab, setImportTab] = useState<'pgn' | 'fen'>('pgn');
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');

  const cursorRef = useRef(0);
  const liveHandleRef = useRef<AnalyzeHandle | null>(null);
  const fullHandleRef = useRef<AnalyzeHandle | null>(null);
  const liveSeqRef = useRef(0);
  const runSeqRef = useRef(0);
  const evalCacheRef = useRef(new Map<string, EngineEvaluation>());
  const lastImportKeyRef = useRef<number | null>(null);

  useEffect(() => {
    cursorRef.current = cursor;
  }, [cursor]);

  const currentNode = nodes[cursor] ?? null;
  const currentFen = currentNode?.fen ?? null;
  const turn: Color = currentFen ? turnOfFen(currentFen) : 'w';

  const moves = useMemo(
    () =>
      nodes.slice(1).map((node) => ({
        san: node.san ?? '',
        color: (node.color ?? 'w') as Color,
      })),
    [nodes],
  );

  const stopFullAnalysis = useCallback((silent = false) => {
    runSeqRef.current += 1;
    fullHandleRef.current?.cancel();
    fullHandleRef.current = null;
    setProgress(null);
    setAnalysisStatus(silent ? 'idle' : 'cancelled');
    if (!silent) toast.info('Разбор остановлен');
  }, [toast]);

  const startFullAnalysis = useCallback(
    async (targetNodes: AnalysisNode[]) => {
      if (targetNodes.length < 2) {
        toast.info('Для разбора нужна партия хотя бы с одним ходом');
        return;
      }
      runSeqRef.current += 1;
      const runId = runSeqRef.current;
      fullHandleRef.current?.cancel();
      liveSeqRef.current += 1;
      liveHandleRef.current?.cancel();

      const total = targetNodes.length;
      const plies = total - 1;
      const depth = plies > 80 ? 11 : plies > 50 ? 12 : 13;
      const started = performance.now();

      setReport(null);
      setSelectedLine(null);
      setAnalysisStatus('running');
      setProgress({ done: 0, total });

      const evaluations: EngineEvaluation[] = [];
      let lastDepth = depth;

      try {
        for (let i = 0; i < total; i++) {
          if (runId !== runSeqRef.current) return;
          const fen = targetNodes[i].fen;
          let evaluation = evalCacheRef.current.get(fen);
          if (!evaluation) {
            const handle = analysisEngine.analyze({ fen, depth, multipv: 1 });
            fullHandleRef.current = handle;
            evaluation = await handle.promise;
            if (runId !== runSeqRef.current) return;
            lastDepth = Math.max(lastDepth, evaluation.depth);
            if (evaluation.lines.length > 0) evalCacheRef.current.set(fen, evaluation);
          }
          evaluations.push(evaluation);
          setProgress({ done: i + 1, total });
          if (targetNodes[cursorRef.current]?.fen === fen && evaluation.lines.length > 0) {
            setLiveEval(evaluation);
            setLiveFen(fen);
          }
          // Yield so progress and board interactions stay responsive between positions.
          await new Promise((resolve) => window.setTimeout(resolve, 0));
        }
        if (runId !== runSeqRef.current) return;

        const winByPly = targetNodes.map((node, index) => winProbabilityWhiteOfFen(node.fen, evaluations[index]));
        const counts: Record<Color, Record<MoveQuality, number>> = { w: emptyCounts(), b: emptyCounts() };
        const accuracies: Record<Color, number[]> = { w: [], b: [] };
        const moveReports: AnalysisReport['moves'] = [];

        for (let i = 1; i < total; i++) {
          const node = targetNodes[i];
          const previous = targetNodes[i - 1];
          const move = moveFromNode(node);
          if (!move) continue;
          const result = classifyMove({
            fenBefore: previous.fen,
            fenAfter: node.fen,
            before: evaluations[i - 1],
            after: evaluations[i],
            move,
            engineBestUci: evaluations[i - 1]?.bestMove,
          });
          moveReports.push({
            ply: i,
            uci: node.uci ?? `${node.from}${node.to}${node.promotion ?? ''}`,
            san: node.san ?? '',
            color: node.color ?? move.color,
            quality: result.quality,
            winLoss: result.winLoss,
            cpLoss: result.cpLoss,
            accuracy: result.accuracy,
            bestUci: result.bestUci,
            bestSan: bestMoveSan(previous.fen, result.bestUci),
          });
          counts[move.color][result.quality] += 1;
          accuracies[move.color].push(result.accuracy);
        }

        const average = (values: number[]) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : 0);
        const finishedReport: AnalysisReport = {
          moves: moveReports,
          accuracy: { w: average(accuracies.w), b: average(accuracies.b) },
          counts,
          winByPly,
          depth: lastDepth,
          durationMs: performance.now() - started,
        };
        setReport(finishedReport);
        setAnalysisStatus('done');
        setProgress({ done: total, total });
        toast.success(
          `Разбор готов! Точность: белые ${Math.round(finishedReport.accuracy.w)}%, чёрные ${Math.round(finishedReport.accuracy.b)}%`,
        );
      } catch (err) {
        if (runId !== runSeqRef.current) return;
        console.error('Full analysis error:', err);
        setAnalysisStatus('error');
        setProgress(null);
        toast.error('Не удалось завершить разбор партии. Попробуйте ещё раз.');
      } finally {
        if (runId === runSeqRef.current) fullHandleRef.current = null;
      }
    },
    [toast],
  );

  const loadPgnInternal = useCallback(
    (pgn: string, autoRun = false) => {
      const parsed = parsePgnInput(pgn);
      stopFullAnalysis(true);
      liveSeqRef.current += 1;
      liveHandleRef.current?.cancel();

      const chess = new Chess(parsed.startFen);
      const nextNodes: AnalysisNode[] = [{ fen: chess.fen() }];
      for (const move of parsed.moves) {
        chess.move({ from: move.from, to: move.to, promotion: move.promotion });
        nextNodes.push({
          fen: chess.fen(),
          san: move.san,
          color: move.color,
          from: move.from,
          to: move.to,
          uci: moveToUci(move),
          captured: move.captured,
          piece: move.piece,
          promotion: move.promotion,
        });
      }
      evalCacheRef.current.clear();
      setNodes(nextNodes);
      setCursor(nextNodes.length - 1);
      cursorRef.current = nextNodes.length - 1;
      setOrientation(chess.turn() === 'w' ? 'b' : 'w');
      setGameInfo({
        white: parsed.headers.White || 'Белые',
        black: parsed.headers.Black || 'Чёрные',
        event: parsed.headers.Event || 'Партия',
        date: parsed.headers.Date || '',
        result: parsed.headers.Result || '*',
      });
      setReport(null);
      setProgress(null);
      setAnalysisStatus('idle');
      setLiveEval(null);
      setLiveFen(null);
      setSelectedLine(null);
      toast.success(`Партия загружена: ${Math.ceil(parsed.moves.length / 2)} ход(ов)`);
      if (autoRun) void startFullAnalysis(nextNodes);
    },
    [startFullAnalysis, stopFullAnalysis, toast],
  );

  const loadFenInternal = useCallback(
    (fenInput: string) => {
      const fen = validateFenInput(fenInput);
      stopFullAnalysis(true);
      liveSeqRef.current += 1;
      liveHandleRef.current?.cancel();
      evalCacheRef.current.clear();
      const nextNodes: AnalysisNode[] = [{ fen }];
      setNodes(nextNodes);
      setCursor(0);
      cursorRef.current = 0;
      setOrientation(turnOfFen(fen));
      setGameInfo(null);
      setReport(null);
      setProgress(null);
      setAnalysisStatus('idle');
      setLiveEval(null);
      setLiveFen(null);
      setSelectedLine(null);
    },
    [stopFullAnalysis],
  );

  // Load a game handed over from the bot/online views or the home history.
  useEffect(() => {
    if (!initialImport || initialImport.key === lastImportKeyRef.current) return;
    lastImportKeyRef.current = initialImport.key;
    try {
      if (initialImport.pgn) loadPgnInternal(initialImport.pgn, Boolean(initialImport.autoRun));
      else if (initialImport.fen) loadFenInternal(initialImport.fen);
    } catch (err) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : 'Не удалось загрузить партию');
    }
  }, [initialImport, loadFenInternal, loadPgnInternal, toast]);

  // ---------------------------------------------------------------- live evaluation for the current position
  useEffect(() => {
    if (!active || !currentFen || analysisStatus === 'running') return;
    if (!analysisEngine) return;
    const fen = currentFen;
    const requestId = ++liveSeqRef.current;
    let cancelled = false;
    setSelectedLine(null);
    setLiveLoading(true);

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const handle = analysisEngine.analyze({
        fen,
        depth: 18,
        multipv: 3,
        onInfo: (evaluation) => {
          if (cancelled || requestId !== liveSeqRef.current) return;
          if (evaluation.lines.length > 0) {
            setLiveEval(evaluation);
            setLiveFen(fen);
          }
        },
      });
      liveHandleRef.current = handle;
      handle.promise
        .then((evaluation) => {
          if (cancelled || requestId !== liveSeqRef.current) return;
          if (evaluation.lines.length > 0) {
            setLiveEval(evaluation);
            setLiveFen(fen);
            evalCacheRef.current.set(fen, evaluation);
          }
          setLiveLoading(false);
        })
        .catch(() => {
          if (requestId === liveSeqRef.current) setLiveLoading(false);
        });
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      liveHandleRef.current?.cancel();
    };
  }, [active, currentFen, analysisStatus]);

  // ---------------------------------------------------------------- board interaction (free play for both sides)
  const targetsMap = useMemo(() => {
    const map = new Map<Square, MoveTarget[]>();
    if (!currentFen) return map;
    let base: Chess;
    try {
      base = new Chess(currentFen);
    } catch {
      return map;
    }
    for (const color of ['w', 'b'] as Color[]) {
      let chess = base;
      if (base.turn() !== color) {
        const parts = currentFen.split(' ');
        parts[1] = color;
        try {
          chess = new Chess(parts.join(' '));
        } catch {
          continue;
        }
      }
      for (const m of chess.moves({ verbose: true })) {
        const list = map.get(m.from) ?? [];
        list.push({ to: m.to, promotion: m.promotion as PromotionPiece | undefined });
        map.set(m.from, list);
      }
    }
    return map;
  }, [currentFen]);

  const targetsFor = useCallback((square: Square): MoveTarget[] => targetsMap.get(square) ?? [], [targetsMap]);

  const handleBoardMove = useCallback(
    (moveInput: { from: Square; to: Square; promotion?: PromotionPiece }) => {
      if (!currentFen) return;
      const base = new Chess(currentFen);
      const piece = base.get(moveInput.from);
      if (!piece) return;
      let working = base;
      if (base.turn() !== piece.color) {
        const parts = currentFen.split(' ');
        parts[1] = piece.color;
        try {
          working = new Chess(parts.join(' '));
        } catch {
          return;
        }
      }
      let move: Move;
      try {
        move = working.move({ from: moveInput.from, to: moveInput.to, promotion: moveInput.promotion });
      } catch {
        return;
      }
      if (analysisStatus === 'running') stopFullAnalysis(true);
      else {
        runSeqRef.current += 1;
        fullHandleRef.current?.cancel();
      }

      const node: AnalysisNode = {
        fen: working.fen(),
        san: move.san,
        color: move.color,
        from: move.from,
        to: move.to,
        uci: moveToUci(move),
        captured: move.captured,
        piece: move.piece,
        promotion: move.promotion,
      };
      const wasTruncated = cursorRef.current < nodes.length - 1;
      const nextNodes = [...nodes.slice(0, cursorRef.current + 1), node];
      const nextCursor = nextNodes.length - 1;
      setNodes(nextNodes);
      setCursor(nextCursor);
      cursorRef.current = nextCursor;
      setReport(null);
      setProgress(null);
      setAnalysisStatus('idle');
      setSelectedLine(null);
      if (wasTruncated) toast.info('Линия изменена: прежнее продолжение заменено новым вариантом');
    },
    [currentFen, nodes, analysisStatus, stopFullAnalysis, toast],
  );

  const goTo = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(nodes.length - 1, index));
      setCursor(clamped);
      cursorRef.current = clamped;
    },
    [nodes.length],
  );

  const step = (delta: number) => goTo(cursorRef.current + delta);

  // keyboard arrows for stepping through moves when the analysis page is visible
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goTo(cursorRef.current - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goTo(cursorRef.current + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, goTo]);

  // ---------------------------------------------------------------- derived view data
  const shownEval = useMemo<EngineEvaluation | null>(() => {
    if (!currentFen) return null;
    if (liveFen === currentFen && liveEval) return liveEval;
    return evalCacheRef.current.get(currentFen) ?? null;
  }, [currentFen, liveEval, liveFen, report, analysisStatus, progress]);

  const checkSquare = useMemo<Square | null>(() => {
    if (!currentFen) return null;
    try {
      const chess = new Chess(currentFen);
      return chess.inCheck() ? findKingSquare(chess, chess.turn()) : null;
    } catch {
      return null;
    }
  }, [currentFen]);

  const arrows = useMemo<BoardArrow[]>(() => {
    if (!currentFen || !shownEval || shownEval.lines.length === 0) return [];
    const candidates = [selectedLine ?? 0, 0];
    for (const index of candidates) {
      const line = shownEval.lines[index];
      if (!line) continue;
      const parsed = parseUci(line.pv[0] ?? '');
      if (parsed) {
        return [{ from: parsed.from, to: parsed.to, color: LINE_COLORS[index] ?? GREEN, width: selectedLine === null ? 15 : 17 }];
      }
    }
    return [];
  }, [currentFen, shownEval, selectedLine]);

  const marks = useMemo<Partial<Record<Square, BoardMark>>>(() => {
    if (!report || cursor === 0) return {};
    const reportMove = report.moves[cursor - 1];
    const node = nodes[cursor];
    if (!reportMove || !node?.to) return {};
    const meta = QUALITY_META[reportMove.quality];
    return { [node.to]: { label: meta.glyph, tone: meta.tone } };
  }, [report, cursor, nodes]);

  const winPct = useMemo(() => {
    if (report && cursor >= 0 && cursor < report.winByPly.length) return report.winByPly[cursor];
    if (currentFen && shownEval) return winProbabilityWhiteOfFen(currentFen, shownEval);
    return 50;
  }, [report, cursor, currentFen, shownEval]);

  const evalLabel = shownEval ? formatEvalNumber(shownEval, turn) : '…';
  const reportMove = report && cursor > 0 ? report.moves[cursor - 1] ?? null : null;
  const currentMeta = reportMove ? QUALITY_META[reportMove.quality] : null;
  const currentLine = shownEval?.lines[selectedLine ?? 0] ?? shownEval?.lines[0] ?? null;
  const engineStatusText = analysisStatus === 'running' ? 'Полный разбор…' : liveLoading ? 'Считает…' : shownEval ? `Глубина ${shownEval.depth}` : 'Загрузка…';
  const movesCount = Math.max(0, nodes.length - 1);
  const currentMoveNumber = cursor === 0 ? 0 : Math.ceil(cursor / 2);

  const openImport = (tab: 'pgn' | 'fen' = 'pgn') => {
    setImportTab(tab);
    setImportText('');
    setImportError('');
    setImportOpen(true);
  };

  const submitImport = (autoRun: boolean) => {
    const text = importText.trim();
    if (!text) {
      setImportError(importTab === 'pgn' ? 'Вставьте PGN или запись ходов' : 'Введите FEN позиции');
      return;
    }
    try {
      if (importTab === 'pgn') loadPgnInternal(text, autoRun);
      else loadFenInternal(text);
      setImportOpen(false);
      setImportError('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Не удалось разобрать данные');
    }
  };

  const handleLoadSample = () => {
    try {
      loadPgnInternal(SAMPLE_PGN, false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Не удалось загрузить пример');
    }
  };

  const handleStartEmpty = () => loadFenInternal(START_FEN);

  const pgnForExport = useMemo(() => {
    if (nodes.length === 0) return '';
    const chess = new Chess(nodes[0].fen);
    try {
      for (const node of nodes.slice(1)) {
        if (!node.from || !node.to) break;
        chess.move({ from: node.from, to: node.to, promotion: node.promotion as PromotionPiece | undefined });
      }
      return buildPgn(chess, {
        white: gameInfo?.white || 'Белые',
        black: gameInfo?.black || 'Чёрные',
        event: gameInfo?.event || 'ГАМБИТ — разбор',
        result: gameInfo?.result && gameInfo.result !== '*' ? gameInfo.result : '*',
      });
    } catch {
      return '';
    }
  }, [nodes, gameInfo]);

  const handleCopyPgn = async () => {
    const ok = await copyToClipboard(pgnForExport);
    if (ok) toast.success('PGN скопирован в буфер обмена');
    else toast.error('Не удалось скопировать PGN');
  };

  const handleDownloadPgn = () => {
    downloadText(`gambit-analysis-${new Date().toISOString().slice(0, 10)}.pgn`, pgnForExport, 'application/x-chess-pgn;charset=utf-8');
    toast.success('PGN сохранён');
  };

  // ---------------------------------------------------------------- render
  return (
    <div className="view view-analysis page-enter">
      <div className="page-head analysis-head">
        <div>
          <span className="eyebrow">
            <ScanSearch size={14} aria-hidden="true" /> Шахматная лаборатория
          </span>
          <h1 className="page-title">
            Разбор <span className="text-gradient">партии</span>
          </h1>
          <p className="page-lead">
            Stockfish оценит каждый ход, найдёт неточности, ошибки и зевки, посчитает точность и построит график оценки. Двигайте фигуры обеих
            сторон, чтобы исследовать варианты.
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn btn-secondary" onClick={() => openImport('pgn')} data-testid="open-import">
            <Upload size={17} aria-hidden="true" /> Загрузить PGN / FEN
          </button>
        </div>
      </div>

      {!currentFen ? (
        <section className="analysis-empty panel page-enter">
          <div className="empty-visual" aria-hidden="true">
            <span className="empty-ring ring-1" />
            <span className="empty-ring ring-2" />
            <span className="empty-orbit orbit-1">
              <img src={pieceImage({ color: 'w', type: 'n' }, settings.pieceSet)} alt="" />
            </span>
            <span className="empty-orbit orbit-2">
              <img src={pieceImage({ color: 'b', type: 'q' }, settings.pieceSet)} alt="" />
            </span>
            <span className="empty-orbit orbit-3">
              <img src={pieceImage({ color: 'w', type: 'k' }, settings.pieceSet)} alt="" />
            </span>
            <span className="empty-center">
              <ScanSearch size={42} strokeWidth={1.6} />
            </span>
          </div>
          <div className="empty-copy">
            <span className="eyebrow">С чего начнём?</span>
            <h2>Загрузите партию — и узнайте, где она перевернулась</h2>
            <p>
              Вставьте PGN из любого сайта или клуба, запись ходов текстом либо FEN позиции. Можно начать и с чистой доски: двигайте фигуры,
              а Stockfish будет мгновенно оценивать возникающие позиции.
            </p>
            <div className="empty-actions">
              <button type="button" className="btn btn-primary btn-lg" onClick={() => openImport('pgn')}>
                <FileText size={18} aria-hidden="true" /> Вставить PGN или ходы
              </button>
              <button type="button" className="btn btn-secondary btn-lg" onClick={handleLoadSample} data-testid="load-sample">
                <Zap size={18} aria-hidden="true" /> Бессмертная партия
              </button>
              <button type="button" className="btn btn-ghost btn-lg" onClick={handleStartEmpty}>
                <SquareIcon size={17} aria-hidden="true" /> С чистой доски
              </button>
            </div>
            <ul className="empty-features">
              <li>
                <Gauge size={16} aria-hidden="true" /> Точность каждого игрока
              </li>
              <li>
                <ListChecks size={16} aria-hidden="true" /> Классификация всех ходов
              </li>
              <li>
                <Lightbulb size={16} aria-hidden="true" /> Лучшее продолжение вместо ошибки
              </li>
            </ul>
          </div>
        </section>
      ) : (
        <div className="analysis-layout">
          <section className="analysis-board-col">
            <div className="analysis-gamebar">
              <div className="gamebar-players">
                {gameInfo ? (
                  <>
                    <span className="gamebar-player">
                      <i className="color-dot white" aria-hidden="true" />
                      <b>{gameInfo.white}</b>
                    </span>
                    <span className="gamebar-vs">vs</span>
                    <span className="gamebar-player">
                      <i className="color-dot black" aria-hidden="true" />
                      <b>{gameInfo.black}</b>
                    </span>
                    {gameInfo.event && <span className="gamebar-event">· {gameInfo.event}</span>}
                  </>
                ) : (
                  <span className="gamebar-player">
                    <SquareIcon size={15} aria-hidden="true" /> Свободная позиция
                  </span>
                )}
              </div>
              <div className="gamebar-right">
                {gameInfo?.result && gameInfo.result !== '*' && <span className="result-chip">{gameInfo.result}</span>}
                <span className="meta-pill">
                  {cursor === 0 ? 'Начальная позиция' : `Ход ${currentMoveNumber} · ${cursor} из ${movesCount}`}
                </span>
              </div>
            </div>

            <div className="board-stage with-eval">
              <EvalBar winPct={winPct} orientation={orientation} label={evalLabel} muted={!shownEval && winPct === 50} />
              <div className="board-wrap">
                <Board
                  fen={currentFen}
                  orientation={orientation}
                  targetsFor={targetsFor}
                  onMove={handleBoardMove}
                  interactive
                  lastMove={currentNode?.from && currentNode?.to ? { from: currentNode.from, to: currentNode.to } : null}
                  checkSquare={checkSquare}
                  arrows={arrows}
                  marks={marks}
                  showCoordinates={settings.showCoordinates}
                />
              </div>
            </div>

            <div className="analysis-nav">
              <div className="nav-cluster">
                <button type="button" className="icon-btn bordered" onClick={() => goTo(0)} disabled={cursor === 0} aria-label="В начало" title="В начало">
                  <ArrowLeftToLine size={18} />
                </button>
                <button type="button" className="icon-btn bordered" onClick={() => step(-1)} disabled={cursor === 0} aria-label="Предыдущий ход" title="Назад (←)">
                  <ChevronLeft size={20} />
                </button>
                <span className="nav-position">
                  {cursor} <small>/ {movesCount}</small>
                </span>
                <button
                  type="button"
                  className="icon-btn bordered"
                  onClick={() => step(1)}
                  disabled={cursor >= nodes.length - 1}
                  aria-label="Следующий ход"
                  title="Вперёд (→)"
                >
                  <ChevronRight size={20} />
                </button>
                <button
                  type="button"
                  className="icon-btn bordered"
                  onClick={() => goTo(nodes.length - 1)}
                  disabled={cursor >= nodes.length - 1}
                  aria-label="В конец"
                  title="В конец"
                >
                  <ArrowRightToLine size={18} />
                </button>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}>
                <FlipVertical2 size={16} aria-hidden="true" /> Перевернуть доску
              </button>
            </div>
            <div className="analysis-tip">
              <Lightbulb size={15} aria-hidden="true" />
              <span>
                Двигайте любые фигуры — за белых или за чёрных. Стрелка показывает лучший ход по версии Stockfish, а клавиши ← → листают партию.
              </span>
            </div>
          </section>

          <aside className="analysis-side">
            <section className="panel engine-panel">
              <div className="engine-panel-head">
                <span className="engine-panel-title">
                  <Cpu size={17} aria-hidden="true" /> Оценка Stockfish
                </span>
                <span className={`engine-live ${liveLoading ? 'pulsing' : ''}`}>
                  <i aria-hidden="true" /> {engineStatusText}
                </span>
              </div>
              <div className="engine-eval-row">
                <span
                  className={`engine-eval-big ${
                    shownEval && winPct > 55 ? 'edge-white' : shownEval && winPct < 45 ? 'edge-black' : ''
                  }`}
                  data-testid="analysis-eval"
                >
                  {evalLabel}
                </span>
                <div className="engine-eval-copy">
                  <span className="engine-eval-line">
                    {currentLine?.scoreType === 'mate'
                      ? `Мат в ${Math.abs(currentLine.value)}`
                      : winPct > 52
                        ? `Перевес белых · ${pieFraction(winPct)}`
                        : winPct < 48
                          ? `Перевес чёрных · ${pieFraction(100 - winPct)}`
                          : 'Примерно равная позиция'}
                  </span>
                  <span className="engine-eval-sub">
                    Оценка сверху вниз: от белых к чёрным{!currentLine && shownEval ? ' · без вариантов' : ''}
                  </span>
                </div>
              </div>
              <div className="win-prob-bar" aria-hidden="true">
                <span className="win-prob-white" style={{ width: `${Math.max(0, Math.min(100, winPct))}%` }} />
              </div>
              <EngineLines evaluation={shownEval} fen={currentFen} selectedLine={selectedLine} onSelectLine={setSelectedLine} maxLines={3} />
            </section>

            <section className="panel review-panel">
              <div className="review-head">
                <div>
                  <span className="side-eyebrow">Полный разбор</span>
                  <h2>Точность и ошибки</h2>
                </div>
                {analysisStatus === 'running' ? (
                  <button type="button" className="btn btn-control danger btn-sm" onClick={() => stopFullAnalysis(false)} data-testid="stop-analysis">
                    <StopCircle size={16} aria-hidden="true" /> Остановить
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void startFullAnalysis(nodes)}
                    disabled={nodes.length < 2}
                    data-testid="run-analysis"
                  >
                    <Play size={15} aria-hidden="true" /> {report ? 'Разобрать заново' : 'Разобрать партию'}
                  </button>
                )}
              </div>

              {analysisStatus === 'running' && progress && (
                <div className="analysis-progress" data-testid="analysis-progress">
                  <div className="progress-copy">
                    <span>Stockfish анализирует позиции…</span>
                    <b>
                      {progress.done} / {progress.total}
                    </b>
                  </div>
                  <div className="progress-track">
                    <span style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />
                  </div>
                  <p>Обычно разбор занимает от 5 до 30 секунд. Можно листать ходы и смотреть за оценкой.</p>
                </div>
              )}

              {report ? (
                <>
                  <div className="accuracy-grid">
                    <div className="accuracy-card accuracy-white">
                      <span className="accuracy-label">
                        <i className="color-dot white" aria-hidden="true" /> Точность белых
                      </span>
                      <span className="accuracy-value" data-testid="accuracy-white">
                        {Math.round(report.accuracy.w)}
                        <small>%</small>
                      </span>
                      <div className="accuracy-track">
                        <span style={{ width: `${report.accuracy.w}%` }} />
                      </div>
                    </div>
                    <div className="accuracy-card accuracy-black">
                      <span className="accuracy-label">
                        <i className="color-dot black" aria-hidden="true" /> Точность чёрных
                      </span>
                      <span className="accuracy-value" data-testid="accuracy-black">
                        {Math.round(report.accuracy.b)}
                        <small>%</small>
                      </span>
                      <div className="accuracy-track">
                        <span style={{ width: `${report.accuracy.b}%` }} />
                      </div>
                    </div>
                  </div>

                  <div className="graph-block">
                    <div className="graph-head">
                      <span>График оценки</span>
                      <small>белые сверху · нажмите на точку, чтобы перейти</small>
                    </div>
                    <EvalGraph winByPly={report.winByPly} report={report} cursor={cursor} onSelect={goTo} />
                  </div>

                  {reportMove && currentMeta && (
                    <div className={`move-insight tone-${currentMeta.tone}`}>
                      <div className="insight-head">
                        <span className={`quality-badge glyph-${currentMeta.tone}`}>{currentMeta.glyph}</span>
                        <div>
                          <b>{currentMeta.label}</b>
                          <span>
                            {currentMoveNumber}
                            {reportMove.color === 'w' ? '.' : '…'} {reportMove.san}
                            {reportMove.bestSan && reportMove.quality !== 'best' ? ` · лучше ${reportMove.bestSan}` : ''}
                          </span>
                        </div>
                        <span className="insight-loss">−{reportMove.winLoss.toFixed(1)}%</span>
                      </div>
                      <p>{qualityDescription(reportMove.quality)}</p>
                      {reportMove.bestSan && reportMove.quality !== 'best' && (
                        <p className="insight-best">
                          Вместо этого Stockfish рекомендовал <b>{reportMove.bestSan}</b>.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="quality-table" role="table" aria-label="Статистика ходов по качеству">
                    <div className="quality-row quality-head" role="row">
                      <span role="columnheader">Ходы</span>
                      <span role="columnheader">Белые</span>
                      <span role="columnheader">Чёрные</span>
                    </div>
                    {QUALITY_ORDER.map((quality) => {
                      const meta = QUALITY_META[quality];
                      const wCount = report.counts.w[quality];
                      const bCount = report.counts.b[quality];
                      return (
                        <div className={`quality-row ${wCount + bCount === 0 ? 'zero' : ''}`} role="row" key={quality}>
                          <span role="cell" className="quality-name">
                            <i className={`glyph-${meta.tone}`}>{meta.glyph}</i> {meta.short}
                          </span>
                          <span role="cell" className="quality-count">{wCount}</span>
                          <span role="cell" className="quality-count">{bCount}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="review-meta">
                    Глубина анализа: {report.depth} · Время: {(report.durationMs / 1000).toFixed(1)} с · Ходов: {movesCount}
                  </div>
                </>
              ) : analysisStatus !== 'running' ? (
                <div className="review-empty">
                  <span className="review-empty-icon" aria-hidden="true">
                    <Gauge size={22} />
                  </span>
                  <p>
                    {analysisStatus === 'cancelled'
                      ? 'Разбор был остановлен. Запустите его снова, когда будете готовы.'
                      : analysisStatus === 'error'
                        ? 'Не удалось завершить разбор. Попробуйте запустить ещё раз.'
                        : 'Нажмите «Разобрать партию» — Stockfish оценит каждый ход, посчитает точность, найдёт неточности, ошибки и зевки, а также построит график оценки.'}
                  </p>
                </div>
              ) : null}
            </section>

            <section className="panel moves-panel">
              <div className="moves-head">
                <span>Ходы партии</span>
                <span>{movesCount > 0 ? `${Math.ceil(movesCount / 2)} ход(ов)` : 'пусто'}</span>
              </div>
              <MoveList
                moves={moves}
                cursor={cursor}
                onSelect={goTo}
                report={report}
                variant="analysis"
                emptyText="В этой позиции ещё нет сыгранных ходов."
              />
            </section>

            <section className="panel export-panel">
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyPgn} disabled={!pgnForExport}>
                <ClipboardCopy size={15} aria-hidden="true" /> Копировать PGN
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleDownloadPgn} disabled={!pgnForExport}>
                <Download size={15} aria-hidden="true" /> Скачать PGN
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('online')}>
                <ChevronsLeft size={15} aria-hidden="true" /> К сетевым партиям
              </button>
            </section>
          </aside>
        </div>
      )}

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Загрузить партию"
        subtitle="PGN, простая запись ходов или FEN-позиция"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setImportOpen(false)}>
              Отмена
            </button>
            {importTab === 'pgn' && (
              <button type="button" className="btn btn-secondary" onClick={() => submitImport(true)} data-testid="import-run">
                <Play size={15} aria-hidden="true" /> Загрузить и разобрать
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => submitImport(false)} data-testid="import-submit">
              <Upload size={15} aria-hidden="true" /> Загрузить
            </button>
          </>
        }
      >
        <div className="import-tabs" role="tablist" aria-label="Формат данных">
          <button
            type="button"
            role="tab"
            aria-selected={importTab === 'pgn'}
            className={`import-tab ${importTab === 'pgn' ? 'active' : ''}`}
            onClick={() => {
              setImportTab('pgn');
              setImportError('');
            }}
          >
            PGN / ходы
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={importTab === 'fen'}
            className={`import-tab ${importTab === 'fen' ? 'active' : ''}`}
            onClick={() => {
              setImportTab('fen');
              setImportError('');
            }}
          >
            FEN позиции
          </button>
        </div>
        {importTab === 'pgn' ? (
          <>
            <p className="import-hint">
              Подойдёт полный PGN с заголовками или просто последовательность ходов, например: <code>1. e4 e5 2. Nf3 Nc6 3. Bb5</code>.
            </p>
            <textarea
              className="import-textarea"
              value={importText}
              onChange={(event) => {
                setImportText(event.target.value);
                if (importError) setImportError('');
              }}
              placeholder={'[Event "Моя партия"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 …'}
              rows={10}
              spellCheck={false}
              data-autofocus
              data-testid="import-textarea"
            />
          </>
        ) : (
          <>
            <p className="import-hint">Вставьте FEN позиции. Активная сторона, рокировки и взятие на проходе учитываются автоматически.</p>
            <textarea
              className="import-textarea mono"
              value={importText}
              onChange={(event) => {
                setImportText(event.target.value);
                if (importError) setImportError('');
              }}
              placeholder="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
              rows={5}
              spellCheck={false}
              data-autofocus
              data-testid="import-textarea"
            />
          </>
        )}
        {importError && (
          <div className="import-error" role="alert" data-testid="import-error">
            <X size={16} aria-hidden="true" /> {importError}
          </div>
        )}
      </Modal>
    </div>
  );
}
