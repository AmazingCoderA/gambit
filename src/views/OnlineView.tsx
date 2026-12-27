import {
  Check,
  CircleAlert,
  Clock3,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Flag,
  FlipVertical2,
  Globe2,
  Handshake,
  Hash,
  Link2,
  ListOrdered,
  LoaderCircle,
  Lock,
  LockOpen,
  LogOut,
  MessageCircle,
  Plus,
  Radar,
  RefreshCw,
  ScanSearch,
  Search,
  Send,
  ShieldCheck,
  Swords,
  UserRound,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { Chess, type Color, type Square } from 'chess.js';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Board, type MoveTarget, type PromotionPiece } from '../components/Board';
import { ConfirmModal, Modal } from '../components/Modal';
import { MoveList } from '../components/MoveList';
import { useToast } from '../components/Toast';
import { TIME_CONTROLS, formatClock, pieceImage, resultForPlayer, resultHeadline, timeControlLabel } from '../lib/chessUtils';
import { errorMessage, getSocket, request } from '../lib/online';
import { useNavigation, useSettings } from '../lib/settingsContext';
import { sound } from '../lib/sounds';
import {
  clearOnlineSession,
  getPlayerToken,
  loadOnlineSession,
  loadPlayerName,
  saveGameToHistory,
  saveOnlineSession,
  savePlayerName,
} from '../lib/storage';
import type {
  Color as BoardColor,
  GameEndReason,
  NetworkInfo,
  OnlineClock,
  OnlinePlayer,
  OnlineRoom,
  PublicRoom,
  QueueState,
  QueueStat,
  SeatColor,
  TimeControlOption,
} from '../types';

const opposite = (color: Color): Color => (color === 'w' ? 'b' : 'w');

function readInviteCode(): string | null {
  try {
    const url = new URL(window.location.href);
    const fromSearch = url.searchParams.get('room');
    let fromHash: string | null = null;
    const hashQueryIndex = url.hash.indexOf('?');
    if (hashQueryIndex >= 0) {
      fromHash = new URLSearchParams(url.hash.slice(hashQueryIndex + 1)).get('room');
      url.hash = url.hash.slice(0, hashQueryIndex);
    }
    if (fromSearch) url.searchParams.delete('room');
    if (fromSearch || fromHash !== null) {
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
    const raw = (fromSearch || fromHash || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    return raw.length === 6 ? raw : null;
  } catch {
    return null;
  }
}

function cleanCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* use legacy fallback */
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

function reasonText(reason: GameEndReason): string {
  switch (reason) {
    case 'checkmate':
      return 'Мат';
    case 'stalemate':
      return 'Пат — ничья';
    case 'repetition':
      return 'Ничья: троекратное повторение';
    case 'insufficient':
      return 'Ничья: недостаточно материала';
    case 'fifty':
      return 'Ничья: правило 50 ходов';
    case 'draw':
      return 'Ничья';
    case 'timeout':
      return 'Время вышло';
    case 'resign':
      return 'Сдача';
    case 'agreement':
      return 'Ничья по соглашению сторон';
    case 'disconnect':
      return 'Соперник не вернулся';
    case 'abandoned':
      return 'Партия прервана';
  }
}

function formatMessageTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

interface SeatCardProps {
  player: OnlinePlayer | null;
  color: BoardColor;
  clockMs: number | null;
  showClock: boolean;
  active: boolean;
  isYou: boolean;
  waiting: boolean;
  status: OnlineRoom['status'];
}

function SeatCard({ player, color, clockMs, showClock, active, isYou, waiting, status }: SeatCardProps) {
  const low = active && clockMs !== null && clockMs < 20000;
  const name = player?.name ?? (waiting ? 'Ожидаем соперника…' : 'Игрок покинул стол');
  const sub = !player
    ? waiting
      ? 'Стол открыт для входа'
      : 'Место свободно'
    : !player.connected
      ? 'Отключился · ждём возвращения'
      : active
        ? 'Ходит'
        : status === 'waiting'
          ? 'Ожидает начала партии'
          : 'На связи';
  return (
    <div
      className={`player-card online-player ${active ? 'turn-active' : ''} ${!player ? 'player-empty' : ''} ${isYou ? 'is-you' : ''}`}
      data-testid={`seat-${color}`}
    >
      <div className={`player-avatar online-avatar color-${color}`} aria-hidden="true">
        {player ? name.trim().charAt(0).toUpperCase() || 'И' : <UserRound size={20} />}
        <span className={`online-dot ${player?.connected ? 'on' : ''}`} />
      </div>
      <div className="player-info">
        <div className="player-name-row">
          <b>{name}</b>
          {isYou && <span className="you-badge">вы</span>}
          {player?.isHost && (
            <span className="host-badge" title="Хозяин стола">
              <Crown size={12} aria-hidden="true" /> хозяин
            </span>
          )}
        </div>
        <div className="player-sub">
          <i className={`color-dot ${color}`} aria-hidden="true" /> {color === 'w' ? 'Белые' : 'Чёрные'} · {sub}
        </div>
      </div>
      {showClock && player && <div className={`player-clock ${active ? 'active' : ''} ${low ? 'low' : ''}`}>{formatClock(clockMs ?? 0)}</div>}
    </div>
  );
}

interface OnlineViewProps {
  active: boolean;
  onHistoryChange: () => void;
}

export function OnlineView({ active, onHistoryChange }: OnlineViewProps) {
  const { settings } = useSettings();
  const { openAnalysis } = useNavigation();
  const toast = useToast();

  const socket = getSocket();
  const tokenRef = useRef<string>(getPlayerToken());
  const [initialInvite] = useState(() => readInviteCode());
  const pendingInviteRef = useRef<string | null>(initialInvite);

  const [connected, setConnected] = useState(socket.connected);
  const [lobby, setLobby] = useState<PublicRoom[]>([]);
  const [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [room, setRoom] = useState<OnlineRoom | null>(null);
  const [orientation, setOrientation] = useState<Color>('w');

  const roomRef = useRef<OnlineRoom | null>(null);
  const nameRef = useRef('');
  const historyCbRef = useRef(onHistoryChange);
  historyCbRef.current = onHistoryChange;

  // Lobby / create
  const [name, setName] = useState(() => loadPlayerName());
  nameRef.current = name;
  const [roomName, setRoomName] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [createColor, setCreateColor] = useState<Color | 'random'>('random');
  const [createTc, setCreateTc] = useState<TimeControlOption>(TIME_CONTROLS[3]);
  const [isPublic, setIsPublic] = useState(true);
  const [creating, setCreating] = useState(false);

  // Join modal
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [joinHint, setJoinHint] = useState<'required' | 'optional'>('optional');
  const [joinError, setJoinError] = useState('');
  const [joining, setJoining] = useState(false);
  const [quickCode, setQuickCode] = useState('');

  // Quick pairing (matchmaking queue)
  const [queueTc, setQueueTc] = useState<TimeControlOption>(TIME_CONTROLS[2]);
  const [queueInfo, setQueueInfo] = useState<QueueState | null>(null);
  const [queueStats, setQueueStats] = useState<QueueStat[]>([]);
  const [queueBusy, setQueueBusy] = useState(false);
  const [searchTick, setSearchTick] = useState(0);
  const searchStartedRef = useRef(0);
  const queueInfoRef = useRef<QueueState | null>(null);
  const [lobbyFilter, setLobbyFilter] = useState('');
  queueInfoRef.current = queueInfo;

  // Room UI
  const [movePending, setMovePending] = useState(false);
  const [tab, setTab] = useState<'moves' | 'chat'>('moves');
  const [chatUnread, setChatUnread] = useState(0);
  const [chatText, setChatText] = useState('');
  const [confirmResign, setConfirmResign] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [clockNow, setClockNow] = useState(() => performance.now());
  const [clockSnapshot, setClockSnapshot] = useState<OnlineClock | null>(null);
  const clockBaseRef = useRef(0);
  const chatListRef = useRef<HTMLDivElement>(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const lastChatCountRef = useRef(0);
  const savedResultKeyRef = useRef<string | null>(null);
  const prevRoomIdRef = useRef<string | null>(null);
  const prevSeatRef = useRef<SeatColor | null>(null);

  // ---------------------------------------------------------------- socket lifecycle
  useEffect(() => {
    let disposed = false;

    const rejoin = async (roomId: string, fallbackName?: string) => {
      await request('room:rejoin', { roomId, token: tokenRef.current, name: nameRef.current.trim() || fallbackName || undefined });
    };

    const handleConnect = async () => {
      if (disposed) return;
      setConnected(true);

      const current = roomRef.current;
      if (current) {
        try {
          await rejoin(current.id, current.you.name);
          return;
        } catch {
          if (disposed) return;
          roomRef.current = null;
          setRoom(null);
          clearOnlineSession();
          toast.info('Стол больше недоступен');
        }
      } else {
        const saved = loadOnlineSession();
        if (saved) {
          try {
            await rejoin(saved.roomId, saved.name);
            if (disposed) return;
            if (roomRef.current) return;
            clearOnlineSession();
          } catch {
            clearOnlineSession();
          }
        }
      }

      if (disposed || roomRef.current) return;
      const invite = pendingInviteRef.current;
      if (invite) {
        pendingInviteRef.current = null;
        setJoinCode(invite);
        setJoinHint('optional');
        setJoinPassword('');
        setJoinError('');
        setJoinOpen(true);
      }
    };

    const handleDisconnect = () => {
      setConnected(false);
      setQueueInfo(null);
      setQueueBusy(false);
    };

    const handleLobby = (rooms: PublicRoom[]) => {
      setLobby(Array.isArray(rooms) ? rooms : []);
    };

    const handleQueueState = (state: QueueState & { waitedMs?: number }) => {
      if (disposed) return;
      if (state?.searching) {
        if (!queueInfoRef.current?.searching) {
          searchStartedRef.current = Date.now() - (typeof state.waitedMs === 'number' ? state.waitedMs : 0);
        }
        setQueueInfo({
          searching: true,
          count: state.count,
          timeControl: state.timeControl,
          joinedAt: state.joinedAt,
        });
      } else {
        setQueueInfo(null);
        setQueueBusy(false);
      }
    };

    const handleQueueStats = (stats: QueueStat[]) => {
      setQueueStats(Array.isArray(stats) ? stats : []);
    };

    const handleQueueMatched = () => {
      setQueueInfo(null);
      setQueueBusy(false);
      toast.success('Соперник найден! Партия начинается…');
    };

    const handleState = (state: OnlineRoom) => {
      if (disposed) return;
      pendingInviteRef.current = null;
      roomRef.current = state;
      setRoom(state);
      setQueueInfo(null);
      setQueueBusy(false);
      setMovePending(false);
      setJoinOpen(false);
      setJoining(false);
      setJoinError('');
      if (state.you.color !== 'spectator') {
        saveOnlineSession({ roomId: state.id, name: state.you.name });
      } else {
        clearOnlineSession();
      }

      // Persist finished online games to local history (once per result).
      if (state.result && state.you.color !== 'spectator' && state.moves.length > 0) {
        const seat = state.you.color;
        const key = `${state.id}|${state.startedAt}|${state.moves.length}|${state.result.score}|${state.result.reason}`;
        if (savedResultKeyRef.current !== key) {
          savedResultKeyRef.current = key;
          const opponent = (seat === 'w' ? state.black : state.white)?.name ?? 'Соперник';
          const outcome =
            resultForPlayer(
              { winner: state.result.winner, reason: state.result.reason, score: state.result.score, title: '', detail: '' },
              seat,
            ) ?? 'draw';
          try {
            saveGameToHistory({
              id: `online-${state.id}-${state.startedAt ?? 0}-${state.moves.length}`,
              date: Date.now(),
              mode: 'online',
              opponent,
              userColor: seat,
              result: outcome,
              resultLabel: outcome === 'win' ? 'Победа' : outcome === 'loss' ? 'Поражение' : 'Ничья',
              detail: reasonText(state.result.reason),
              moves: state.moves.length,
              pgn: state.pgn,
            });
            historyCbRef.current();
          } catch {
            /* history is best-effort */
          }
        }
      }
    };

    const handleClosed = () => {
      roomRef.current = null;
      setRoom(null);
      clearOnlineSession();
      toast.info('Стол закрыт хозяином');
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('lobby:rooms', handleLobby);
    socket.on('room:state', handleState);
    socket.on('room:closed', handleClosed);
    socket.on('queue:state', handleQueueState);
    socket.on('queue:stats', handleQueueStats);
    socket.on('queue:matched', handleQueueMatched);

    if (socket.connected) void handleConnect();

    return () => {
      disposed = true;
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('lobby:rooms', handleLobby);
      socket.off('room:state', handleState);
      socket.off('room:closed', handleClosed);
      socket.off('queue:state', handleQueueState);
      socket.off('queue:stats', handleQueueStats);
      socket.off('queue:matched', handleQueueMatched);
    };
  }, [socket, toast]);

  // Refresh the lobby list whenever the tab becomes visible.
  useEffect(() => {
    if (!active) return;
    request<PublicRoom[]>('lobby:list')
      .then((rooms) => {
        if (Array.isArray(rooms)) setLobby(rooms);
      })
      .catch(() => undefined);
  }, [active]);

  useEffect(() => {
    let alive = true;
    fetch('/api/network')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: NetworkInfo | null) => {
        if (alive && data) setNetwork(data);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const trimmed = name.trim();
    if (trimmed.length >= 2) savePlayerName(trimmed);
  }, [name]);

  // Reset the board orientation whenever we enter a new room or change seats.
  useEffect(() => {
    const current = room;
    if (!current) {
      prevRoomIdRef.current = null;
      prevSeatRef.current = null;
      return;
    }
    if (prevRoomIdRef.current !== current.id || prevSeatRef.current !== current.you.color) {
      prevRoomIdRef.current = current.id;
      prevSeatRef.current = current.you.color;
      setOrientation(current.you.color === 'b' ? 'b' : 'w');
      setTab('moves');
      setChatUnread(0);
      setChatText('');
      lastChatCountRef.current = current.chat.length;
    }
  }, [room]);

  // Local clock interpolation between server snapshots.
  useEffect(() => {
    clockBaseRef.current = performance.now();
    setClockSnapshot(room?.clocks ?? null);
    setClockNow(performance.now());
  }, [room]);

  useEffect(() => {
    if (!room || room.status !== 'playing' || !room.timeControl.initial) return;
    const timer = window.setInterval(() => setClockNow(performance.now()), 100);
    return () => window.clearInterval(timer);
  }, [room?.id, room?.status, room?.timeControl.initial]);

  // Unread chat counter.
  useEffect(() => {
    if (!room) return;
    const count = room.chat.length;
    const previous = lastChatCountRef.current;
    if (count > previous && tabRef.current !== 'chat') {
      const newMessages = room.chat.slice(previous).filter((m) => !m.system).length;
      if (newMessages > 0) setChatUnread((value) => value + newMessages);
    }
    lastChatCountRef.current = count;
  }, [room?.chat.length, room?.id]);

  // Auto-scroll chat when open.
  useEffect(() => {
    if (tab !== 'chat') return;
    const list = chatListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [tab, room?.chat.length]);

  const shootSound = useCallback(
    (move: { san: string; promotion?: string }) => {
      // SAN from the server lets us pick a fitting sound without replaying the game.
      if (move.san.includes('#')) sound.play('check');
      else if (move.san.includes('+')) sound.play('check');
      else if (move.san.includes('=Q') || move.san.includes('=R') || move.san.includes('=B') || move.san.includes('=N')) sound.play('promote');
      else if (move.san.includes('x')) sound.play('capture');
      else if (move.san === 'O-O' || move.san === 'O-O-O') sound.play('castle');
      else sound.play('move');
    },
    [],
  );

  // Play a sound when a new move arrives, and a result sound once.
  const lastMoveCountRef = useRef(0);
  const lastResultKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!room) {
      lastMoveCountRef.current = 0;
      lastResultKeyRef.current = null;
      return;
    }
    const count = room.moves.length;
    if (count > lastMoveCountRef.current) {
      const move = room.moves[count - 1];
      if (move) shootSound(move);
    }
    lastMoveCountRef.current = count;
    if (room.result) {
      const key = `${room.id}|${room.startedAt}|${count}|${room.result.score}`;
      if (lastResultKeyRef.current !== key) {
        lastResultKeyRef.current = key;
        const outcome = resultForPlayer(
          { winner: room.result.winner, reason: room.result.reason, score: room.result.score, title: '', detail: '' },
          room.you.color,
        );
        window.setTimeout(() => sound.play(outcome === 'win' ? 'win' : outcome === 'loss' ? 'lose' : 'draw'), 220);
      }
    }
  }, [room?.moves.length, room?.result, room?.id, room?.startedAt, room?.you.color, shootSound]);

  // ---------------------------------------------------------------- derived room state
  const myColor: SeatColor = room?.you.color ?? 'spectator';
  const mySeat: Color | null = myColor === 'w' || myColor === 'b' ? myColor : null;
  const bottomColor: Color = orientation;
  const topColor: Color = opposite(orientation);

  const displayClocks = useMemo(() => {
    if (!room || !clockSnapshot) return { w: 0, b: 0 };
    const tick =
      room.status === 'playing' && room.timeControl.initial > 0 && clockSnapshot.ticking
        ? Math.max(0, clockNow - clockBaseRef.current)
        : 0;
    return {
      w: Math.max(0, clockSnapshot.w - (clockSnapshot.turn === 'w' ? tick : 0)),
      b: Math.max(0, clockSnapshot.b - (clockSnapshot.turn === 'b' ? tick : 0)),
    };
  }, [room?.status, room?.timeControl.initial, clockSnapshot, clockNow]);

  const canMove = Boolean(room && room.status === 'playing' && mySeat && room.turn === mySeat && connected && !movePending);

  const targetsMap = useMemo(() => {
    const map = new Map<Square, MoveTarget[]>();
    if (!room || !canMove) return map;
    try {
      const chess = new Chess(room.fen);
      for (const m of chess.moves({ verbose: true })) {
        const list = map.get(m.from) ?? [];
        list.push({ to: m.to, promotion: m.promotion as PromotionPiece | undefined });
        map.set(m.from, list);
      }
    } catch {
      /* invalid position should never come from the server */
    }
    return map;
  }, [room?.fen, canMove]);

  const targetsFor = useCallback((square: Square): MoveTarget[] => targetsMap.get(square) ?? [], [targetsMap]);

  const seatPlayer = (current: OnlineRoom, color: Color): OnlinePlayer | null => (color === 'w' ? current.white : current.black);
  const opponentColor: Color | null = mySeat ? opposite(mySeat) : null;
  const opponent = room && opponentColor ? seatPlayer(room, opponentColor) : null;
  const opponentDisconnected = Boolean(room && mySeat && room.status === 'playing' && opponent && !opponent.connected);
  const incomingDraw = Boolean(room && room.status === 'playing' && mySeat && room.drawOfferBy && room.drawOfferBy !== mySeat);
  const myDrawOffer = Boolean(room && mySeat && room.drawOfferBy === mySeat);
  const myRematchVoted = Boolean(room && mySeat && room.rematchVotes[mySeat]);
  const bothSeats = Boolean(room?.white && room?.black);
  const isSpectator = myColor === 'spectator';

  const shareBase = network?.publicUrl || network?.lanUrls[0] || (typeof window !== 'undefined' ? window.location.origin : '');
  const inviteLink = room ? `${shareBase}/?room=${room.id}#/online` : '';
  const lanAddress = network?.lanUrls[0] ?? (typeof window !== 'undefined' ? window.location.origin : '');

  const searching = Boolean(queueInfo?.searching);

  useEffect(() => {
    if (!searching) return;
    const timer = window.setInterval(() => setSearchTick((value) => value + 1), 500);
    return () => window.clearInterval(timer);
  }, [searching]);

  // Countdown until the absent opponent is forfeited automatically (100 s after disconnect).
  const [disconnectNow, setDisconnectNow] = useState(() => Date.now());
  const forfeitAt = room?.forfeitAt ?? null;
  useEffect(() => {
    if (!opponentDisconnected || !forfeitAt) return;
    setDisconnectNow(Date.now());
    const timer = window.setInterval(() => setDisconnectNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [opponentDisconnected, forfeitAt]);
  const forfeitLeftSec =
    opponentDisconnected && forfeitAt ? Math.max(0, Math.ceil((forfeitAt - disconnectNow) / 1000)) : null;

  // ---------------------------------------------------------------- lobby actions
  const validateName = (): string | null => {
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      toast.error('Укажите имя: от 2 до 24 символов');
      return null;
    }
    return trimmed;
  };

  const handleFindGame = async () => {
    if (queueBusy || searching) return;
    const validName = validateName();
    if (!validName) return;
    if (!connected) {
      toast.error('Нет соединения с сервером. Попробуйте через секунду.');
      return;
    }
    setQueueBusy(true);
    pendingInviteRef.current = null;
    try {
      await request('queue:join', {
        name: validName,
        token: tokenRef.current,
        timeControl: { initial: queueTc.initial, increment: queueTc.increment },
      });
    } catch (err) {
      toast.error(errorMessage(err));
      setQueueInfo(null);
      setQueueBusy(false);
    }
  };

  const handleCancelQueue = async () => {
    try {
      await request('queue:leave');
    } catch {
      /* queue:state from the server is authoritative; clear locally anyway */
    }
    setQueueInfo(null);
    setQueueBusy(false);
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (creating) return;
    const validName = validateName();
    if (!validName) return;
    if (password.length > 0 && password.length < 4) {
      toast.error('Пароль должен содержать минимум 4 символа');
      return;
    }
    if (!connected) {
      toast.error('Нет соединения с сервером. Попробуйте через секунду.');
      return;
    }
    setCreating(true);
    try {
      await request('room:create', {
        name: validName,
        roomName: roomName.trim(),
        password: password || undefined,
        color: createColor,
        timeControl: { initial: createTc.initial, increment: createTc.increment },
        isPublic,
        token: tokenRef.current,
      });
      setPassword('');
      setRoomName('');
      pendingInviteRef.current = null;
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const openJoin = (code: string, hint: 'required' | 'optional') => {
    setJoinCode(cleanCode(code));
    setJoinPassword('');
    setJoinHint(hint);
    setJoinError('');
    setJoinOpen(true);
  };

  const handleQuickJoin = (event: FormEvent) => {
    event.preventDefault();
    const code = cleanCode(quickCode);
    if (code.length !== 6) {
      toast.error('Код стола состоит из 6 символов');
      return;
    }
    openJoin(code, 'optional');
  };

  const handleJoinSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (joining) return;
    const validName = validateName();
    if (!validName) {
      setJoinError('Укажите имя: от 2 до 24 символов');
      return;
    }
    const code = cleanCode(joinCode);
    if (code.length !== 6) {
      setJoinError('Код стола состоит из 6 символов');
      return;
    }
    setJoining(true);
    setJoinError('');
    try {
      await request('room:join', {
        roomId: code,
        name: validName,
        password: joinPassword,
        token: tokenRef.current,
      });
      pendingInviteRef.current = null;
      setJoinOpen(false);
      setJoinPassword('');
      setQuickCode('');
    } catch (err) {
      setJoinError(errorMessage(err));
    } finally {
      setJoining(false);
    }
  };

  // ---------------------------------------------------------------- room actions
  const handleBoardMove = (move: { from: Square; to: Square; promotion?: PromotionPiece }) => {
    const current = roomRef.current;
    if (!current || !mySeat || current.status !== 'playing' || current.turn !== mySeat || movePending || !connected) return;
    try {
      const chess = new Chess(current.fen);
      chess.move({ from: move.from, to: move.to, promotion: move.promotion });
    } catch {
      return;
    }
    setMovePending(true);
    request('room:move', { from: move.from, to: move.to, promotion: move.promotion })
      .catch((err) => {
        toast.error(errorMessage(err));
      })
      .finally(() => setMovePending(false));
  };

  const handleOfferDraw = async () => {
    if (!room || room.status !== 'playing' || !mySeat) return;
    try {
      await request('room:draw-offer');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const handleAcceptDraw = async () => {
    try {
      await request('room:draw-accept');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const handleDeclineDraw = async () => {
    try {
      await request('room:draw-decline');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const handleResign = async () => {
    setConfirmResign(false);
    try {
      await request('room:resign');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const handleClaim = async () => {
    if (claiming) return;
    setClaiming(true);
    try {
      await request('room:claim');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setClaiming(false);
    }
  };

  const handleRematch = async () => {
    if (!room || room.status !== 'finished' || !mySeat) return;
    try {
      await request('room:rematch');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const leaveRoomNow = async () => {
    setConfirmLeave(false);
    const previous = roomRef.current;
    try {
      await request('room:leave');
    } catch {
      /* even if the server is unreachable, leave locally */
    }
    clearOnlineSession();
    pendingInviteRef.current = null;
    roomRef.current = null;
    savedResultKeyRef.current = null;
    setRoom(null);
    setMovePending(false);
    setTab('moves');
    setChatUnread(0);
    setChatText('');
    setClaiming(false);
    toast.info(previous?.status === 'playing' ? 'Партия завершена. Вы покинули стол.' : 'Вы покинули стол');
  };

  const handleLeaveRequest = () => {
    const current = roomRef.current;
    if (current && current.status === 'playing' && mySeat) setConfirmLeave(true);
    else void leaveRoomNow();
  };

  const handleChatSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const text = chatText.trim();
    if (!text) return;
    try {
      await request('room:chat', { text });
      setChatText('');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const copyInviteLink = async () => {
    if (!room) return;
    const ok = await copyToClipboard(inviteLink);
    if (ok) toast.success('Ссылка-приглашение скопирована');
    else toast.error('Не удалось скопировать ссылку');
  };

  const copyRoomCode = async () => {
    if (!room) return;
    const ok = await copyToClipboard(room.id);
    if (ok) toast.success(`Код стола ${room.id} скопирован`);
    else toast.error('Не удалось скопировать код');
  };

  const copyLanAddress = async () => {
    if (!lanAddress) return;
    const ok = await copyToClipboard(lanAddress);
    if (ok) toast.success('Адрес скопирован');
  };

  const handleAnalyzeRoom = () => {
    const current = roomRef.current;
    if (!current || current.moves.length === 0) return;
    openAnalysis({ pgn: current.pgn, autoRun: true });
  };

  const openChatTab = () => {
    setTab('chat');
    tabRef.current = 'chat';
    setChatUnread(0);
  };

  const joinModal = (
    <Modal
      open={joinOpen}
      onClose={() => {
        setJoinOpen(false);
        setJoinError('');
      }}
      title="Войти за стол"
      subtitle={joinHint === 'required' ? 'Этот стол защищён паролем' : 'Введите код комнаты и пароль, если он задан'}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={() => setJoinOpen(false)} disabled={joining}>
            Отмена
          </button>
          <button type="submit" form="join-room-form" className="btn btn-primary" disabled={joining} data-testid="join-submit">
            {joining ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <LogOut size={16} aria-hidden="true" />}
            {joining ? 'Входим…' : 'Войти за стол'}
          </button>
        </>
      }
    >
      <form id="join-room-form" className="form-stack" onSubmit={handleJoinSubmit}>
        <label className="field">
          <span>Код стола</span>
          <input
            className="mono code-input"
            value={joinCode}
            onChange={(event) => {
              setJoinCode(cleanCode(event.target.value));
              if (joinError) setJoinError('');
            }}
            placeholder="ABC123"
            maxLength={6}
            autoComplete="off"
            spellCheck={false}
            data-autofocus
            data-testid="join-code"
          />
        </label>
        <label className="field">
          <span>
            Пароль {joinHint === 'required' ? <b className="required-mark">*</b> : <small>если стол защищён</small>}
          </span>
          <input
            type="password"
            value={joinPassword}
            onChange={(event) => {
              setJoinPassword(event.target.value);
              if (joinError) setJoinError('');
            }}
            placeholder={joinHint === 'required' ? 'Введите пароль' : 'Можно оставить пустым'}
            maxLength={64}
            autoComplete="off"
            data-testid="join-password"
          />
        </label>
        <label className="field">
          <span>Ваше имя</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Например, Магнус"
            maxLength={24}
            data-testid="join-name"
          />
        </label>
        {joinError && (
          <div className="form-error" role="alert" data-testid="join-error">
            <CircleAlert size={16} aria-hidden="true" /> {joinError}
          </div>
        )}
      </form>
    </Modal>
  );

  // ---------------------------------------------------------------- render: lobby
  if (!room) {
    const query = lobbyFilter.trim().toLowerCase();
    const filteredLobby = query
      ? lobby.filter((table) =>
          [table.name, table.hostName, table.id, table.whiteName ?? '', table.blackName ?? ''].some((value) => value.toLowerCase().includes(query)),
        )
      : lobby;
    const queueSeconds = Math.max(0, Math.floor((Date.now() - searchStartedRef.current) / 1000));
    void searchTick;
    const queueTime = `${String(Math.floor(queueSeconds / 60)).padStart(2, '0')}:${String(queueSeconds % 60).padStart(2, '0')}`;
    return (
      <div className="view view-online page-enter">
        <div className="page-head">
          <div>
            <span className="eyebrow">
              <Globe2 size={14} aria-hidden="true" /> Сетевая арена
            </span>
            <h1 className="page-title">
              Играйте <span className="text-gradient">где угодно</span>
            </h1>
            <p className="page-lead">
              Создайте стол с паролем или без, играйте с другом в локальной сети или через интернет по белому IP. Часы, чат, реванш и разбор
              партии — всё уже внутри.
            </p>
          </div>
        </div>

        <div className="lobby-profile panel">
          <div className="profile-field">
            <span className="profile-icon" aria-hidden="true">
              <UserRound size={20} />
            </span>
            <label>
              <span>Ваше имя за столом</span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Например, Магнус"
                maxLength={24}
                data-testid="lobby-name"
              />
            </label>
          </div>
          <div className="network-box">
            <span className="profile-icon" aria-hidden="true">
              <Wifi size={20} />
            </span>
            <div className="network-copy">
              <span>Адрес для локальной сети</span>
              <code data-testid="lan-address">{lanAddress}</code>
            </div>
            <button type="button" className="icon-btn bordered" onClick={copyLanAddress} aria-label="Скопировать адрес" title="Скопировать адрес">
              <Copy size={16} />
            </button>
          </div>
          <div className={`conn-pill ${connected ? 'online' : 'offline'}`}>
            {connected ? <Wifi size={15} aria-hidden="true" /> : <WifiOff size={15} aria-hidden="true" />}
            {connected ? 'Сервер на связи' : 'Нет соединения'}
          </div>
        </div>

        <section className="panel queue-panel" data-testid="queue-panel">
          <div className="queue-copy">
            <span className="queue-icon" aria-hidden="true">
              <Radar size={24} />
            </span>
            <div>
              <span className="side-eyebrow">Быстрый поиск · очередь</span>
              <h2>Найти соперника</h2>
              <p>Встаньте в очередь — сервер сам подберёт игрока с тем же контролем времени и сразу начнёт партию. Цвета разыгрываются случайно.</p>
            </div>
          </div>

          {searching && queueInfo ? (
            <div className="queue-searching" data-testid="queue-status">
              <span className="queue-radar" aria-hidden="true">
                <i />
                <i />
                <b />
              </span>
              <div className="queue-search-copy">
                <b>
                  Ищем соперника… <span className="mono">{queueTime}</span>
                </b>
                <span>
                  {timeControlLabel(queueInfo.timeControl)} · в очереди ещё {Math.max(0, queueInfo.count - 1)} · обычно поиск занимает меньше минуты
                </span>
              </div>
              <button type="button" className="btn btn-secondary" onClick={handleCancelQueue} data-testid="cancel-queue">
                <X size={16} aria-hidden="true" /> Отменить поиск
              </button>
            </div>
          ) : (
            <div className="queue-controls">
              <div className="tc-grid queue-tc" role="radiogroup" aria-label="Контроль времени для поиска">
                {TIME_CONTROLS.filter((tc) => tc.initial > 0).map((tc) => {
                  const active = queueTc.id === tc.id;
                  const waiting = queueStats.find((s) => s.initial === tc.initial && s.increment === tc.increment)?.count ?? 0;
                  return (
                    <button
                      key={tc.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`tc-chip ${active ? 'active' : ''}`}
                      onClick={() => setQueueTc(tc)}
                      data-queue-tc={tc.id}
                    >
                      <Clock3 size={15} aria-hidden="true" />
                      <span>{tc.label}</span>
                      {waiting > 0 && (
                        <em className="queue-count" title="Сейчас в очереди">
                          {waiting}
                        </em>
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="btn btn-primary btn-lg queue-find-btn"
                onClick={handleFindGame}
                disabled={queueBusy || !connected}
                data-testid="find-game"
              >
                {queueBusy ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <Swords size={18} aria-hidden="true" />}
                {queueBusy ? 'Подключаемся к очереди…' : 'Найти игру'}
              </button>
            </div>
          )}
        </section>

        <div className="online-lobby-grid">
          <section className="panel create-panel">
            <div className="panel-heading">
              <span className="step-badge">01</span>
              <div>
                <h2>Создать стол</h2>
                <p>Соперник сможет сесть по коду, ссылке или найти стол в списке открытых.</p>
              </div>
            </div>

            <form className="form-stack" onSubmit={handleCreate}>
              <label className="field">
                <span>
                  Название стола <small>необязательно</small>
                </span>
                <input
                  value={roomName}
                  onChange={(event) => setRoomName(event.target.value)}
                  placeholder="Например, Блиц до победы"
                  maxLength={40}
                  data-testid="create-room-name"
                />
              </label>

              <label className="field">
                <span>
                  Пароль на партию <small>необязательно · минимум 4 символа</small>
                </span>
                <div className="input-with-btn">
                  <input
                    type={showPass ? 'text' : 'password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Оставьте пустым для входа без пароля"
                    maxLength={64}
                    autoComplete="new-password"
                    data-testid="create-password"
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Скрыть пароль' : 'Показать пароль'}
                    title={showPass ? 'Скрыть пароль' : 'Показать пароль'}
                  >
                    {showPass ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </label>

              <div className="field">
                <span>Ваш цвет</span>
                <div className="segmented color-select" role="radiogroup" aria-label="Ваш цвет">
                  {(
                    [
                      { value: 'w', label: 'Белые', img: pieceImage({ color: 'w', type: 'k' }, settings.pieceSet) },
                      { value: 'random', label: 'Жребий' },
                      { value: 'b', label: 'Чёрные', img: pieceImage({ color: 'b', type: 'k' }, settings.pieceSet) },
                    ] as Array<{ value: Color | 'random'; label: string; img?: string }>
                  ).map((option) => {
                    const isActive = createColor === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={isActive}
                        className={`segment ${isActive ? 'active' : ''}`}
                        onClick={() => setCreateColor(option.value)}
                        data-create-color={option.value}
                      >
                        {option.img ? <img src={option.img} alt="" /> : <ShieldCheck size={18} aria-hidden="true" />}
                        <span>{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="field">
                <span>Контроль времени</span>
                <div className="tc-grid" role="radiogroup" aria-label="Контроль времени">
                  {TIME_CONTROLS.map((tc) => {
                    const isActive = createTc.id === tc.id;
                    return (
                      <button
                        key={tc.id}
                        type="button"
                        role="radio"
                        aria-checked={isActive}
                        className={`tc-chip ${isActive ? 'active' : ''}`}
                        onClick={() => setCreateTc(tc)}
                        data-create-tc={tc.id}
                      >
                        <Clock3 size={15} aria-hidden="true" />
                        <span>{tc.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="setting-row compact">
                <span className="setting-icon" aria-hidden="true">
                  {isPublic ? <Globe2 size={18} /> : <Lock size={18} />}
                </span>
                <span className="setting-copy">
                  <span className="setting-label">Публичный стол</span>
                  <span className="setting-desc">Показывать в списке открытых — любой сможет сесть или посмотреть партию.</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isPublic}
                  aria-label="Публичный стол"
                  className={`switch ${isPublic ? 'on' : ''}`}
                  onClick={() => setIsPublic((v) => !v)}
                  data-testid="create-public"
                >
                  <span className="switch-thumb" />
                </button>
              </div>

              <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={creating} data-testid="create-room">
                {creating ? <LoaderCircle size={19} className="spin" aria-hidden="true" /> : password ? <Lock size={19} aria-hidden="true" /> : <Plus size={19} aria-hidden="true" />}
                {creating ? 'Создаём стол…' : password ? 'Создать закрытый стол' : 'Создать стол'}
              </button>
              <p className="form-note">
                <ShieldCheck size={14} aria-hidden="true" /> Пароль хранится на сервере только в виде криптографического хеша и не передаётся другим
                игрокам.
              </p>
            </form>
          </section>

          <div className="online-right">
            <section className="panel join-code-panel">
              <div className="join-code-copy">
                <span className="step-badge">02</span>
                <div>
                  <h2>Есть код стола?</h2>
                  <p>Введите 6 символов — и вы за столом.</p>
                </div>
              </div>
              <form className="join-code-form" onSubmit={handleQuickJoin}>
                <input
                  className="mono code-input"
                  value={quickCode}
                  onChange={(event) => setQuickCode(cleanCode(event.target.value))}
                  placeholder="ABC123"
                  maxLength={6}
                  aria-label="Код стола"
                  data-testid="quick-code"
                />
                <button type="submit" className="btn btn-secondary" disabled={quickCode.length !== 6 || !connected} data-testid="quick-join">
                  <LogOut size={16} aria-hidden="true" /> Войти
                </button>
              </form>
            </section>

            <section className="panel tables-panel">
              <div className="tables-head">
                <div>
                  <span className="side-eyebrow">Лобби</span>
                  <h2>Открытые столы</h2>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => request<PublicRoom[]>('lobby:list').then((rooms) => Array.isArray(rooms) && setLobby(rooms)).catch(() => undefined)}
                >
                  <RefreshCw size={15} aria-hidden="true" /> Обновить
                </button>
              </div>

              <label className="tables-search">
                <Search size={16} aria-hidden="true" />
                <input
                  value={lobbyFilter}
                  onChange={(event) => setLobbyFilter(event.target.value)}
                  placeholder="Поиск по названию, имени или коду стола"
                  aria-label="Поиск столов"
                  data-testid="tables-search"
                />
                {lobbyFilter && (
                  <button type="button" className="tables-search-clear" onClick={() => setLobbyFilter('')} aria-label="Очистить поиск">
                    <X size={14} />
                  </button>
                )}
              </label>

              {lobby.length === 0 ? (
                <div className="tables-empty">
                  <span className="tables-empty-icon" aria-hidden="true">
                    <Users size={28} />
                  </span>
                  <b>Пока никого нет</b>
                  <p>Создайте первый стол — он сразу появится в списке. Или встаньте в очередь и найдите соперника автоматически.</p>
                </div>
              ) : filteredLobby.length === 0 ? (
                <div className="tables-empty">
                  <span className="tables-empty-icon" aria-hidden="true">
                    <Search size={26} />
                  </span>
                  <b>Ничего не найдено</b>
                  <p>По запросу «{lobbyFilter.trim()}» открытых столов нет. Попробуйте изменить запрос или сбросьте фильтр.</p>
                </div>
              ) : (
                <div className="tables-list" data-testid="tables-list">
                  {filteredLobby.map((table) => (
                    <article key={table.id} className="table-row">
                      <div className="table-main">
                        <div className="table-title-line">
                          <span className={`status-dot ${table.status}`} aria-hidden="true" />
                          <b>{table.name}</b>
                          {table.hasPassword && (
                            <span className="lock-badge" title="Стол защищён паролем">
                              <Lock size={12} aria-hidden="true" /> пароль
                            </span>
                          )}
                        </div>
                        <div className="table-meta">
                          <span>Хозяин: {table.hostName}</span>
                          <span className="dot-sep">·</span>
                          <span>{timeControlLabel(table.timeControl)}</span>
                          <span className="dot-sep">·</span>
                          <span>{table.status === 'waiting' ? 'ждёт соперника' : 'партия идёт'}</span>
                          {table.spectators > 0 && (
                            <>
                              <span className="dot-sep">·</span>
                              <span className="muted">
                                <Eye size={13} aria-hidden="true" /> {table.spectators}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="table-side">
                        <span className="table-code mono">{table.id}</span>
                        <button
                          type="button"
                          className={`btn btn-sm ${table.status === 'waiting' ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => openJoin(table.id, table.hasPassword ? 'required' : 'optional')}
                          disabled={!connected}
                          data-testid={`join-table-${table.id}`}
                        >
                          {table.status === 'waiting' ? 'Сесть за стол' : 'Наблюдать'}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <div className="lobby-note">
              <ShieldCheck size={18} aria-hidden="true" />
              <p>
                <b>Как играть по сети.</b> В локальной сети друзья заходят по адресу <code>{lanAddress}</code>. Для игры через интернет откройте
                порт на роутере или разверните ГАМБИТ на сервере с белым IP — подробная инструкция в <code>README.md</code>.
              </p>
            </div>
          </div>
        </div>

        {joinModal}
      </div>
    );
  }

  // ---------------------------------------------------------------- render: room
  const topPlayer = seatPlayer(room, topColor);
  const bottomPlayer = seatPlayer(room, bottomColor);
  const waitingForOpponent = room.status === 'waiting';
  const showClocks = room.timeControl.initial > 0;
  const outcome = room.result ? resultForPlayer({ ...room.result, title: '', detail: '' }, mySeat ?? 'spectator') : null;
  const tone = mySeat
    ? outcome === 'win'
      ? 'win'
      : outcome === 'loss'
        ? 'loss'
        : 'draw'
    : room.result?.winner
      ? 'win'
      : 'draw';
  const headline = room.result ? (mySeat ? resultHeadline({ ...room.result, title: '', detail: '' }, mySeat) : resultHeadline({ ...room.result, title: '', detail: '' }, 'spectator')) : '';
  const statusLabel =
    room.status === 'waiting'
      ? 'Ожидаем соперника'
      : room.status === 'finished'
        ? 'Партия завершена'
        : room.turn === mySeat
          ? 'Ваш ход'
          : mySeat
            ? 'Ход соперника'
            : 'Партия идёт';
  const activeColor = room.turn;

  return (
    <div className="view view-online-room page-enter">
      {!connected && (
        <div className="conn-banner" role="status">
          <LoaderCircle size={16} className="spin" aria-hidden="true" /> Соединение потеряно. Переподключаемся к серверу…
        </div>
      )}

      <div className="game-topline">
        <button type="button" className="btn btn-ghost btn-sm" onClick={handleLeaveRequest} data-testid="leave-room">
          <LogOut size={16} aria-hidden="true" /> Покинуть стол
        </button>
        <div className="game-meta-pills">
          <span className="meta-pill">
            <Hash size={14} aria-hidden="true" /> {room.id}
          </span>
          <span className="meta-pill">
            <Clock3 size={14} aria-hidden="true" /> {timeControlLabel(room.timeControl)}
          </span>
          <span className={`meta-pill ${room.hasPassword ? '' : 'accent'}`}>
            {room.hasPassword ? <Lock size={14} aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />}
            {room.hasPassword ? 'С паролем' : 'Открытый вход'}
          </span>
        </div>
      </div>

      <div className="game-layout online-layout">
        <section className="game-board-col">
          <SeatCard
            player={topPlayer}
            color={topColor}
            clockMs={showClocks ? displayClocks[topColor] : null}
            showClock={showClocks && !waitingForOpponent}
            active={room.status === 'playing' && activeColor === topColor}
            isYou={mySeat === topColor}
            waiting={waitingForOpponent}
            status={room.status}
          />

          <div className="board-stage">
            <div className="board-wrap">
              <Board
                fen={room.fen}
                orientation={orientation}
                targetsFor={targetsFor}
                onMove={handleBoardMove}
                interactive={canMove}
                lastMove={room.lastMove}
                checkSquare={room.checkSquare}
                showCoordinates={settings.showCoordinates}
              />

              {waitingForOpponent && (
                <div className="waiting-overlay" data-testid="waiting-overlay">
                  <div className="waiting-card">
                    <span className="waiting-pulse" aria-hidden="true">
                      <Users size={26} />
                    </span>
                    <span className="eyebrow">Стол открыт</span>
                    <h2>Ожидаем соперника…</h2>
                    <p>Отправьте другу код или ссылку. Как только он войдёт, партия начнётся автоматически.</p>
                    <button type="button" className="room-code-big mono" onClick={copyRoomCode} title="Скопировать код" data-testid="room-code-big">
                      {room.id} <Copy size={18} aria-hidden="true" />
                    </button>
                    <div className="invite-row">
                      <input value={inviteLink} readOnly aria-label="Ссылка-приглашение" onFocus={(event) => event.target.select()} />
                      <button type="button" className="btn btn-secondary btn-sm" onClick={copyInviteLink}>
                        <Link2 size={15} aria-hidden="true" /> Копировать
                      </button>
                    </div>
                    {room.hasPassword && (
                      <span className="waiting-pass">
                        <Lock size={13} aria-hidden="true" /> Для входа нужен пароль, который вы задали при создании
                      </span>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={handleLeaveRequest}>
                      Закрыть стол
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <SeatCard
            player={bottomPlayer}
            color={bottomColor}
            clockMs={showClocks ? displayClocks[bottomColor] : null}
            showClock={showClocks && !waitingForOpponent}
            active={room.status === 'playing' && activeColor === bottomColor}
            isYou={mySeat === bottomColor}
            waiting={waitingForOpponent}
            status={room.status}
          />

          {incomingDraw && room.status === 'playing' && (
            <div className="draw-offer-banner" role="alert">
              <Handshake size={18} aria-hidden="true" />
              <span>Соперник предлагает ничью</span>
              <div className="draw-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={handleAcceptDraw} data-testid="draw-accept">
                  Принять
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={handleDeclineDraw} data-testid="draw-decline">
                  Отклонить
                </button>
              </div>
            </div>
          )}

          {opponentDisconnected && (
            <div className="draw-offer-banner offline" role="alert" data-testid="opponent-offline">
              <WifiOff size={18} aria-hidden="true" />
              <span>
                Соперник потерял соединение.{' '}
                {forfeitLeftSec !== null && forfeitLeftSec > 0
                  ? `Автопобеда через ${forfeitLeftSec} с, если он не вернётся.`
                  : 'Идёт автопобеда…'}{' '}
                Можно также сразу зафиксировать ничью.
              </span>
              <div className="draw-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleOfferDraw}
                  disabled={!connected}
                  data-testid="claim-draw"
                  title="Соперник офлайн — ничья принимается автоматически"
                >
                  <Handshake size={14} aria-hidden="true" /> Зафиксировать ничью
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleClaim} disabled={claiming} data-testid="claim-win">
                  {claiming ? 'Секунду…' : 'Присудить победу'}
                </button>
              </div>
            </div>
          )}

          <div className="game-controls online-controls">
            <button type="button" className="btn btn-control" onClick={() => setOrientation((o) => opposite(o))}>
              <FlipVertical2 size={16} aria-hidden="true" /> <span>Перевернуть</span>
            </button>
            {mySeat && room.status === 'playing' && (
              <>
                <button
                  type="button"
                  className="btn btn-control"
                  onClick={handleOfferDraw}
                  disabled={incomingDraw || !connected || (myDrawOffer && !opponentDisconnected)}
                  data-testid="offer-draw"
                >
                  <Handshake size={16} aria-hidden="true" />{' '}
                  <span>{opponentDisconnected ? 'Зафиксировать ничью' : myDrawOffer ? 'Ничья предложена' : 'Предложить ничью'}</span>
                </button>
                <button type="button" className="btn btn-control danger" onClick={() => setConfirmResign(true)} disabled={!connected} data-testid="online-resign">
                  <Flag size={16} aria-hidden="true" /> <span>Сдаться</span>
                </button>
              </>
            )}
            {room.status === 'finished' && (
              <>
                {mySeat && bothSeats && (
                  <button
                    type="button"
                    className="btn btn-primary btn-control"
                    onClick={handleRematch}
                    disabled={myRematchVoted || !connected}
                    data-testid="online-rematch"
                  >
                    {myRematchVoted ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
                    <span>{myRematchVoted ? 'Ждём соперника…' : 'Реванш'}</span>
                  </button>
                )}
                <button type="button" className="btn btn-control" onClick={handleAnalyzeRoom} disabled={room.moves.length === 0} data-testid="online-analyze">
                  <ScanSearch size={16} aria-hidden="true" /> <span>Разобрать партию</span>
                </button>
              </>
            )}
            {isSpectator && room.status !== 'finished' && (
              <span className="spectator-note">
                <Eye size={16} aria-hidden="true" /> Режим наблюдателя
              </span>
            )}
          </div>
        </section>

        <aside className="game-side panel online-side">
          <div className="side-head">
            <div>
              <span className="side-eyebrow">Стол {room.id}</span>
              <h2>{room.name}</h2>
            </div>
            <button type="button" className="icon-btn bordered" onClick={copyRoomCode} aria-label="Скопировать код стола" title="Скопировать код стола">
              <Copy size={16} />
            </button>
          </div>

          <div className="room-status-row">
            <span className={`status-pill ${room.status === 'playing' ? 'live' : room.status}`}>
              <i aria-hidden="true" /> {statusLabel}
            </span>
            <span className="meta-pill">
              <Users size={14} aria-hidden="true" /> {room.spectators > 0 ? `${room.spectators} наблюд.` : 'без наблюдателей'}
            </span>
          </div>

          {isSpectator && (
            <div className="spectator-banner">
              <Eye size={16} aria-hidden="true" /> Вы наблюдаете за партией. Ходы и чат доступны только игрокам.
            </div>
          )}

          {room.status === 'finished' && room.result && (
            <div className={`result-banner result-${tone}`} data-testid="online-result">
              <span className="result-banner-icon" aria-hidden="true">
                {tone === 'win' ? <Crown size={20} /> : tone === 'loss' ? <Flag size={20} /> : <Handshake size={20} />}
              </span>
              <div>
                <b>{headline}</b>
                <span>
                  {reasonText(room.result.reason)} · счёт {room.result.score}
                </span>
              </div>
            </div>
          )}

          {myDrawOffer && room.status === 'playing' && (
            <div className="sent-offer">
              <Handshake size={15} aria-hidden="true" /> Вы предложили ничью. Ждём ответа соперника…
            </div>
          )}

          <div className="side-tabs" role="tablist" aria-label="Панель стола">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'moves'}
              className={`side-tab ${tab === 'moves' ? 'active' : ''}`}
              onClick={() => setTab('moves')}
            >
              <ListOrdered size={15} aria-hidden="true" /> Ходы
              <span className="tab-count">{room.moves.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'chat'}
              className={`side-tab ${tab === 'chat' ? 'active' : ''}`}
              onClick={openChatTab}
              data-testid="chat-tab"
            >
              <MessageCircle size={15} aria-hidden="true" /> Чат
              {chatUnread > 0 && <span className="tab-unread">{chatUnread}</span>}
            </button>
          </div>

          {tab === 'moves' ? (
            <div className="moves-card online-moves">
              <MoveList
                moves={room.moves}
                emptyText={waitingForOpponent ? 'Партия начнётся, как только соперник сядет за стол.' : 'Ходов пока нет. Белые начинают!'}
              />
            </div>
          ) : (
            <div className="chat-panel">
              <div className="chat-list" ref={chatListRef} data-testid="chat-list">
                {room.chat.length === 0 && <div className="chat-empty">Сообщений пока нет. Поздоровайтесь с соперником!</div>}
                {room.chat.map((message) => {
                  if (message.system) {
                    return (
                      <div key={message.id} className="chat-system">
                        {message.text}
                      </div>
                    );
                  }
                  const own = message.color === mySeat || (isSpectator && message.color === 'spectator');
                  return (
                    <div key={message.id} className={`chat-message ${own ? 'own' : ''}`}>
                      <div className="chat-meta">
                        <b>{message.name}</b>
                        {message.color === 'w' && <i className="color-dot white" aria-hidden="true" />}
                        {message.color === 'b' && <i className="color-dot black" aria-hidden="true" />}
                        {message.color === 'spectator' && <Eye size={12} aria-label="наблюдатель" />}
                        <span>{formatMessageTime(message.at)}</span>
                      </div>
                      <div className="chat-bubble">{message.text}</div>
                    </div>
                  );
                })}
              </div>
              <form className="chat-form" onSubmit={handleChatSubmit}>
                <input
                  value={chatText}
                  onChange={(event) => setChatText(event.target.value)}
                  placeholder={connected ? 'Сообщение сопернику…' : 'Нет соединения…'}
                  maxLength={300}
                  disabled={!connected}
                  aria-label="Сообщение в чат"
                  data-testid="chat-input"
                />
                <button type="submit" className="btn btn-primary btn-icon" disabled={!connected || chatText.trim().length === 0} aria-label="Отправить" data-testid="chat-send">
                  <Send size={16} />
                </button>
              </form>
            </div>
          )}

          <div className="side-actions online-side-actions">
            <button type="button" className="btn btn-ghost btn-block" onClick={copyInviteLink}>
              <Link2 size={16} aria-hidden="true" /> Копировать ссылку-приглашение
            </button>
            {room.status === 'finished' && (
              <button type="button" className="btn btn-secondary btn-block" onClick={handleAnalyzeRoom} disabled={room.moves.length === 0}>
                <ScanSearch size={16} aria-hidden="true" /> Разобрать партию в лаборатории
              </button>
            )}
          </div>

          <p className="side-footnote">
            {mySeat
              ? 'Ходы отправляются на сервер и проверяются по правилам. Часы ведёт сервер, поэтому результат не зависит от скорости вашего компьютера.'
              : 'Вы в режиме наблюдателя. Чтобы играть, покиньте стол и создайте свой или присоединитесь к другому.'}
          </p>
        </aside>
      </div>

      <ConfirmModal
        open={confirmResign}
        title="Сдаться?"
        message="Партия завершится, а победа достанется сопернику. После игры вы сможете разобрать её в лаборатории."
        confirmLabel="Сдаться"
        tone="danger"
        onConfirm={handleResign}
        onCancel={() => setConfirmResign(false)}
      />
      <ConfirmModal
        open={confirmLeave}
        title="Покинуть партию?"
        message="Если вы выйдете сейчас, партия завершится и будет засчитана как поражение. Вы уверены?"
        confirmLabel="Покинуть стол"
        tone="danger"
        onConfirm={leaveRoomNow}
        onCancel={() => setConfirmLeave(false)}
      />
    </div>
  );
}
