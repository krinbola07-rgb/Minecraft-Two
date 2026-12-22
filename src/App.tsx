import { useCallback, useEffect, useRef, useState } from 'react';
import { VoxelLogo } from './components/VoxelLogo';
import { createGameEngine, type GameEngine } from './game/engine';
import {
  BLOCK_NAMES,
  CAMERA_MODE_LABELS,
  DEFAULT_APPEARANCE,
  type CameraMode,
  type CharacterAppearance,
  type EyeStyle,
  type GameOptions,
  type HairStyle,
  type HeadgearStyle,
  type HoldSlot,
  type MouthStyle,
  type OutfitStyle,
} from './game/types';

const SPLASH_TEXTS = [
  'Água que flui!',
  'As árvores caem!',
  'Sem lag (quase)!',
  'Feito no celular!',
  'Agora com física!',
  'Bloco no ar cai!',
  'Mergulhe fundo!',
  'Panorama de verdade!',
  'Também em 3D!',
  'Corte a árvore!',
];

const QUALITY_LABELS = ['Auto', 'Baixa', 'Média', 'Alta', 'Ultra'];
const DEFAULT_OPT: GameOptions = { q: 0, fov: 75, sens: 1, fps: true };

const SLOT_SWATCHES: { slot: HoldSlot; label: string; color: string }[] = [
  { slot: 1, label: 'Grama', color: '#6aaa40' },
  { slot: 2, label: 'Terra', color: '#866043' },
  { slot: 3, label: 'Pedra', color: '#7d7d7d' },
  { slot: 4, label: 'Madeira', color: '#b28e54' },
  { slot: 0, label: 'Mão', color: '#c48e6a' },
];

const SKIN_TONES = [
  { label: 'Clara', color: '#ecc0a2' },
  { label: 'Pêssego', color: '#c48e6a' },
  { label: 'Dourada', color: '#b57b4c' },
  { label: 'Morena', color: '#8e5a38' },
  { label: 'Escura', color: '#583522' },
];

const HAIR_STYLES: { id: HairStyle; label: string }[] = [
  { id: 'adventure', label: 'Aventureiro' },
  { id: 'long', label: 'Longo' },
  { id: 'ponytail', label: 'Rabo Cavalo' },
  { id: 'spiky', label: 'Espetado' },
  { id: 'bob', label: 'Curto' },
];

const HAIR_COLORS = ['#4a2c1a', '#1d1e24', '#d8ad4c', '#b84a27', '#d96b9c', '#3878c8'];

const OUTFIT_STYLES: { id: OutfitStyle; label: string }[] = [
  { id: 'coat', label: 'Casaco' },
  { id: 'hoodie', label: 'Moletom' },
  { id: 'tunic', label: 'Túnica' },
  { id: 'armor', label: 'Armadura' },
];

const OUTFIT_COLORS = ['#2e6a8e', '#a63434', '#3b7d48', '#6e4394', '#b8882e', '#2b2f38'];

const EYE_STYLES: { id: EyeStyle; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'bright', label: 'Brilhante' },
  { id: 'determined', label: 'Focado' },
  { id: 'cute', label: 'Cílios' },
];

const EYE_COLORS = ['#2d94ad', '#2fa85a', '#6e4124', '#8648c4', '#d48a28', '#c43838'];

const MOUTH_STYLES: { id: MouthStyle; label: string }[] = [
  { id: 'neutral', label: 'Normal' },
  { id: 'smile', label: 'Sorriso' },
  { id: 'happy', label: 'Alegre' },
  { id: 'cool', label: 'Confiante' },
];

const HEADGEAR_STYLES: { id: HeadgearStyle; label: string }[] = [
  { id: 'none', label: 'Sem chapéu' },
  { id: 'hat', label: 'Chapéu' },
  { id: 'crown', label: 'Coroa' },
];

type CustomTab = 'body' | 'hair' | 'outfit' | 'acc' | 'eyes' | 'face';

function loadOptions(): GameOptions {
  try {
    const raw = localStorage.getItem('mc2opt');
    if (raw) return { ...DEFAULT_OPT, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return { ...DEFAULT_OPT };
}

function saveOptions(opt: GameOptions) {
  try {
    localStorage.setItem('mc2opt', JSON.stringify(opt));
  } catch {
    // ignore
  }
}

function loadAppearance(): CharacterAppearance {
  try {
    const raw = localStorage.getItem('mc2char');
    if (raw) return { ...DEFAULT_APPEARANCE, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return { ...DEFAULT_APPEARANCE };
}

function saveAppearance(app: CharacterAppearance) {
  try {
    localStorage.setItem('mc2char', JSON.stringify(app));
  } catch {
    // ignore
  }
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const previewBoxRef = useRef<HTMLDivElement | null>(null);
  const previewDragRef = useRef<{ id: number | null; lastX: number }>({
    id: null,
    lastX: 0,
  });
  const stickRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const stickPointerId = useRef<number | null>(null);
  const newWorldTimer = useRef<number | null>(null);

  const [opt, setOpt] = useState<GameOptions>(loadOptions);
  const [appearance, setAppearance] = useState<CharacterAppearance>(loadAppearance);
  const [menuMode, setMenuMode] = useState<'title' | 'pause' | 'playing'>('title');
  const [screen, setScreen] = useState<'main' | 'opt' | 'ctl' | 'custom'>('main');
  const [customTab, setCustomTab] = useState<CustomTab>('body');
  const [panoReady, setPanoReady] = useState(false);
  const [hold, setHold] = useState<HoldSlot>(0);
  const [cameraMode, setCameraMode] = useState<CameraMode>('first');
  const [fpsText, setFpsText] = useState('');
  const [underwater, setUnderwater] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [newArmed, setNewArmed] = useState(false);
  const [splash, setSplash] = useState(
    () => SPLASH_TEXTS[(Math.random() * SPLASH_TEXTS.length) | 0],
  );
  const [isTouch, setIsTouch] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(pointer:coarse)').matches
      : false,
  );

  // Generate procedural stone texture CSS variable for retro buttons
  useEffect(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d');
    if (g) {
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 32; x++) {
          const v =
            (118 +
              (((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) + 1) *
                20) |
            0;
          g.fillStyle = `rgb(${v},${v},${v})`;
          g.fillRect(x, y, 1, 1);
        }
      }
      document.documentElement.style.setProperty(
        '--stone',
        `url(${c.toDataURL()})`,
      );
    }

    const mq = window.matchMedia('(pointer:coarse)');
    const onMq = () => setIsTouch(mq.matches);
    mq.addEventListener('change', onMq);
    return () => mq.removeEventListener('change', onMq);
  }, []);

  // Initialize Three.js engine once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = createGameEngine(canvas, opt, appearance, {
      onPanoReady: () => setPanoReady(true),
      onActiveChange: (isActive) => {
        if (isActive) {
          setMenuMode('playing');
          setScreen('main');
        }
      },
      onPauseOpen: () => {
        setMenuMode('pause');
        setScreen('main');
      },
      onHoldChange: (slot) => setHold(slot),
      onCameraModeChange: (mode) => setCameraMode(mode),
      onFpsChange: (text) => setFpsText(text),
      onUnderwaterChange: (un) => setUnderwater(un),
      onContextLost: (lost) => setContextLost(lost),
    });
    engineRef.current = engine;

    return () => {
      if (newWorldTimer.current) window.clearTimeout(newWorldTimer.current);
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync preview DOM bounding rect & zoom focus with engine
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const showPreview =
      menuMode === 'title' && (screen === 'main' || screen === 'custom');
    engine.setPreviewElement(showPreview ? previewBoxRef.current : null);
    const faceZoom =
      screen === 'custom' &&
      (customTab === 'hair' ||
        customTab === 'eyes' ||
        customTab === 'face' ||
        customTab === 'acc');
    engine.setPreviewFocus(faceZoom ? 'face' : 'full');
  }, [menuMode, screen, customTab, panoReady]);

  const updateOpt = useCallback((patch: Partial<GameOptions>) => {
    setOpt((prev) => {
      const next = { ...prev, ...patch };
      saveOptions(next);
      engineRef.current?.updateOptions(next);
      return next;
    });
  }, []);

  const updateAppearance = useCallback((patch: Partial<CharacterAppearance>) => {
    setAppearance((prev) => {
      const next = { ...prev, ...patch };
      saveAppearance(next);
      engineRef.current?.setAppearance(next);
      return next;
    });
  }, []);

  const randomizeAppearance = () => {
    const pick = <T,>(arr: readonly T[]): T =>
      arr[(Math.random() * arr.length) | 0];
    const next: CharacterAppearance = {
      gender: Math.random() < 0.5 ? 'boy' : 'girl',
      skinTone: pick(SKIN_TONES).color,
      hairStyle: pick(HAIR_STYLES).id,
      hairColor: pick(HAIR_COLORS),
      outfitStyle: pick(OUTFIT_STYLES).id,
      outfitColor: pick(OUTFIT_COLORS),
      eyeColor: pick(EYE_COLORS),
      eyeStyle: pick(EYE_STYLES).id,
      mouthStyle: pick(MOUTH_STYLES).id,
      blush: Math.random() < 0.45,
      backpack: Math.random() < 0.7,
      glasses: Math.random() < 0.35,
      scarf: Math.random() < 0.35,
      headgear: pick(HEADGEAR_STYLES).id,
    };
    saveAppearance(next);
    setAppearance(next);
    engineRef.current?.setAppearance(next);
  };

  const handlePlay = () => {
    if (!panoReady) return;
    setMenuMode('playing');
    setScreen('main');
    engineRef.current?.play();
  };

  const handleNewWorld = () => {
    if (newArmed) {
      if (newWorldTimer.current) window.clearTimeout(newWorldTimer.current);
      setNewArmed(false);
      engineRef.current?.newWorld();
      handlePlay();
    } else {
      setNewArmed(true);
      newWorldTimer.current = window.setTimeout(() => {
        setNewArmed(false);
      }, 2600);
    }
  };

  const handleSaveAndQuit = () => {
    engineRef.current?.saveAndQuitToTitle();
    setMenuMode('title');
    setScreen('main');
    setSplash(SPLASH_TEXTS[(Math.random() * SPLASH_TEXTS.length) | 0]);
  };

  const updateStickFromEvent = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = stickRef.current;
    const kn = knobRef.current;
    if (!st || !kn) return;
    const r = st.getBoundingClientRect();
    let dx = (e.clientX - r.left - 60) / 50;
    let dy = (e.clientY - r.top - 60) / 50;
    const l = Math.hypot(dx, dy);
    if (l > 1) {
      dx /= l;
      dy /= l;
    }
    engineRef.current?.setJoy(dx, -dy);
    kn.style.left = `${36 + dx * 40}px`;
    kn.style.top = `${36 + dy * 40}px`;
  };

  const resetStick = () => {
    stickPointerId.current = null;
    engineRef.current?.setJoy(0, 0);
    if (knobRef.current) {
      knobRef.current.style.left = '36px';
      knobRef.current.style.top = '36px';
    }
  };

  const onPreviewPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    previewDragRef.current = { id: e.pointerId, lastX: e.clientX };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const onPreviewPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (previewDragRef.current.id !== e.pointerId) return;
    const dx = e.clientX - previewDragRef.current.lastX;
    previewDragRef.current.lastX = e.clientX;
    engineRef.current?.rotatePreview(dx * 0.015);
  };

  const onPreviewPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (previewDragRef.current.id === e.pointerId) {
      previewDragRef.current.id = null;
    }
  };

  const activeSwatch =
    SLOT_SWATCHES.find((s) => s.slot === hold) || SLOT_SWATCHES[4];
  const isPlaying = menuMode === 'playing';

  const renderOptionsScreen = () => (
    <div className="scr" id="s-opt">
      <h2 className="mt">Opções</h2>
      <button
        type="button"
        className="mb"
        id="bQ"
        onClick={() => updateOpt({ q: (opt.q + 1) % 5 })}
      >
        Qualidade: {QUALITY_LABELS[opt.q]}
      </button>
      <div className="sw">
        <input
          type="range"
          id="slFov"
          min={60}
          max={100}
          step={1}
          value={opt.fov}
          onChange={(e) => updateOpt({ fov: Number(e.target.value) })}
        />
        <span>Campo de visão: {opt.fov}</span>
      </div>
      <div className="sw">
        <input
          type="range"
          id="slSens"
          min={0.4}
          max={2.5}
          step={0.1}
          value={opt.sens}
          onChange={(e) => updateOpt({ sens: Number(e.target.value) })}
        />
        <span>Sensibilidade: {opt.sens.toFixed(1)}</span>
      </div>
      <button
        type="button"
        className="mb"
        id="bFps"
        onClick={() => updateOpt({ fps: !opt.fps })}
      >
        Mostrar FPS: {opt.fps ? 'SIM' : 'NÃO'}
      </button>
      <button
        type="button"
        className="mb"
        id="bBack1"
        onClick={() => setScreen('main')}
      >
        Voltar
      </button>
    </div>
  );

  const renderControlsScreen = () => (
    <div className="scr" id="s-ctl">
      <h2 className="mt">Controles</h2>
      <ul className="ctl-list">
        <li>
          <b>WASD</b>mover
        </li>
        <li>
          <b>Espaço</b>pular / nadar
        </li>
        <li>
          <b>Shift</b>correr
        </li>
        <li>
          <b>Mouse esq.</b>quebrar (segure)
        </li>
        <li>
          <b>Mouse dir.</b>colocar bloco
        </li>
        <li>
          <b>1 a 4</b>segurar bloco
        </li>
        <li>
          <b>5 ou 0</b>mão vazia
        </li>
        <li>
          <b>Scroll</b>trocar item
        </li>
        <li>
          <b>V ou C</b>trocar câmera (1ª / 3ª)
        </li>
        <li>
          <b>Esc</b>pausar / menu
        </li>
        <li>
          <b>Celular</b>joystick e botões
        </li>
      </ul>
      <button
        type="button"
        className="mb"
        id="bBack2"
        onClick={() => setScreen('main')}
      >
        Voltar
      </button>
    </div>
  );

  return (
    <>
      <canvas id="worldCanvas" ref={canvasRef} />

      {isPlaying && underwater && <div id="uw" />}
      {menuMode !== 'title' && opt.fps && fpsText && <div id="fps">{fpsText}</div>}
      {isPlaying && cameraMode !== 'front' && <div id="cross" />}

      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 text-center text-xs text-white p-6">
          Contexto WebGL perdido. Restaurando renderização...
        </div>
      )}

      {isPlaying && !isTouch && (
        <>
          <button
            type="button"
            id="camBtn"
            onClick={() => engineRef.current?.cycleCameraMode()}
            title="Trocar câmera (V ou C)"
          >
            <span>[V]</span>
            <span>{CAMERA_MODE_LABELS[cameraMode]}</span>
          </button>

          <button
            type="button"
            id="pauseBtn"
            onClick={() => engineRef.current?.openPause()}
            title="Pausar jogo (Esc)"
          >
            [Esc] Menu
          </button>

          <div id="hotbar" aria-label="Barra de itens">
            {SLOT_SWATCHES.map((item, idx) => (
              <button
                key={item.slot}
                type="button"
                className={`hb-slot${hold === item.slot ? ' active' : ''}`}
                onClick={() => engineRef.current?.setHold(item.slot)}
                title={`${idx + 1}: ${item.label}`}
              >
                <span
                  className="hb-swatch"
                  style={{ backgroundColor: item.color }}
                />
                <span>{idx + 1}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {isPlaying && isTouch && (
        <div id="touch">
          <div
            id="stick"
            ref={stickRef}
            onPointerDown={(e) => {
              stickPointerId.current = e.pointerId;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateStickFromEvent(e);
            }}
            onPointerMove={(e) => {
              if (e.pointerId === stickPointerId.current) {
                updateStickFromEvent(e);
              }
            }}
            onPointerUp={(e) => {
              if (e.pointerId === stickPointerId.current) resetStick();
            }}
            onPointerCancel={(e) => {
              if (e.pointerId === stickPointerId.current) resetStick();
            }}
          >
            <div id="knob" ref={knobRef} />
          </div>

          <button
            type="button"
            className="tb"
            id="bBreak"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              engineRef.current?.setMining(true);
            }}
            onPointerUp={() => engineRef.current?.setMining(false)}
            onPointerCancel={() => engineRef.current?.setMining(false)}
          >
            Quebrar
          </button>

          <button
            type="button"
            className="tb"
            id="bPlace"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              engineRef.current?.triggerPlace();
            }}
          >
            Colocar
          </button>

          <button
            type="button"
            className="tb"
            id="bJump"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              engineRef.current?.setJump(true);
            }}
            onPointerUp={() => engineRef.current?.setJump(false)}
            onPointerCancel={() => engineRef.current?.setJump(false)}
          >
            Pular
          </button>

          <button
            type="button"
            className="tb"
            id="bItem"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              engineRef.current?.cycleHold(1);
            }}
          >
            <span
              className="hb-swatch"
              style={{
                backgroundColor: activeSwatch.color,
                width: 14,
                height: 14,
              }}
            />
            <span>{BLOCK_NAMES[hold]}</span>
          </button>

          <button
            type="button"
            id="bCam"
            aria-label="Trocar câmera"
            onPointerDown={(e) => {
              e.stopPropagation();
              engineRef.current?.cycleCameraMode();
            }}
          >
            {CAMERA_MODE_LABELS[cameraMode]}
          </button>

          <button
            type="button"
            id="bMenu"
            aria-label="Pausar jogo"
            onClick={() => engineRef.current?.openPause()}
          >
            II
          </button>
        </div>
      )}

      {/* IN-GAME PAUSE MENU */}
      {menuMode === 'pause' && (
        <div id="pauseOv">
          <div id="mwrap">
            {screen === 'main' && (
              <div className="scr" id="s-pause">
                <h2 className="mt">Menu do Jogo</h2>
                <button
                  type="button"
                  className="mb big"
                  onClick={handlePlay}
                >
                  Resume
                </button>
                <button
                  type="button"
                  className="mb"
                  onClick={() => engineRef.current?.cycleCameraMode()}
                >
                  Perspectiva: {CAMERA_MODE_LABELS[cameraMode]}
                </button>
                <div className="row">
                  <button
                    type="button"
                    className="mb"
                    onClick={() => setScreen('opt')}
                  >
                    Opções
                  </button>
                  <button
                    type="button"
                    className="mb"
                    onClick={() => setScreen('ctl')}
                  >
                    Controles
                  </button>
                </div>
                <button
                  type="button"
                  className="mb"
                  onClick={handleSaveAndQuit}
                >
                  Save and quit back to title
                </button>
              </div>
            )}
            {screen === 'opt' && renderOptionsScreen()}
            {screen === 'ctl' && renderControlsScreen()}
          </div>
        </div>
      )}

      {/* MAIN TITLE SCREEN + CUSTOMIZER */}
      {menuMode === 'title' && (
        <div
          id="ov"
          className={`${panoReady ? 'ready' : ''} ${screen !== 'main' ? 'sub' : ''}`}
        >
          <div id="shade" />
          <div id="mwrap">
            <VoxelLogo splash={splash} />

            {screen === 'main' && (
              <div className="title-grid">
                <div className="scr" id="s-main">
                  <button
                    type="button"
                    className="mb big"
                    id="bPlay"
                    onClick={handlePlay}
                  >
                    Jogar
                  </button>
                  <button
                    type="button"
                    className="mb"
                    id="bNew"
                    onClick={handleNewWorld}
                  >
                    {newArmed ? 'Apagar e criar? Toque de novo' : 'Novo mundo'}
                  </button>
                  <div className="row">
                    <button
                      type="button"
                      className="mb"
                      id="bOpt"
                      onClick={() => setScreen('opt')}
                    >
                      Opções
                    </button>
                    <button
                      type="button"
                      className="mb"
                      id="bCtl"
                      onClick={() => setScreen('ctl')}
                    >
                      Controles
                    </button>
                  </div>
                </div>

                <div className="char-stage">
                  <div
                    className="char-viewport"
                    ref={previewBoxRef}
                    onPointerDown={onPreviewPointerDown}
                    onPointerMove={onPreviewPointerMove}
                    onPointerUp={onPreviewPointerUp}
                    onPointerCancel={onPreviewPointerUp}
                  >
                    <span className="char-hint">Arraste para girar</span>
                  </div>
                  <button
                    type="button"
                    className="mb"
                    id="bCustom"
                    onClick={() => setScreen('custom')}
                  >
                    Customizar
                  </button>
                </div>
              </div>
            )}

            {screen === 'custom' && (
              <div className="custom-layout">
                <div className="custom-stage">
                  <div
                    className="char-viewport"
                    ref={previewBoxRef}
                    onPointerDown={onPreviewPointerDown}
                    onPointerMove={onPreviewPointerMove}
                    onPointerUp={onPreviewPointerUp}
                    onPointerCancel={onPreviewPointerUp}
                  >
                    <span className="char-hint">Arraste para girar</span>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="mb"
                      onClick={randomizeAppearance}
                    >
                      Aleatório
                    </button>
                    <button
                      type="button"
                      className="mb"
                      onClick={() => setScreen('main')}
                    >
                      Voltar
                    </button>
                  </div>
                </div>

                <div className="custom-panel">
                  <div className="tab-row">
                    {(
                      [
                        ['body', 'Corpo'],
                        ['hair', 'Cabelo'],
                        ['outfit', 'Roupa'],
                        ['acc', 'Acess.'],
                        ['eyes', 'Olhos'],
                        ['face', 'Rosto'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`tab-btn${customTab === id ? ' active' : ''}`}
                        onClick={() => setCustomTab(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {customTab === 'body' && (
                    <div className="opt-section">
                      <span className="opt-label">Personagem</span>
                      <div className="choice-grid">
                        <button
                          type="button"
                          className={`choice-btn${appearance.gender === 'boy' ? ' active' : ''}`}
                          onClick={() => updateAppearance({ gender: 'boy' })}
                        >
                          Menino
                        </button>
                        <button
                          type="button"
                          className={`choice-btn${appearance.gender === 'girl' ? ' active' : ''}`}
                          onClick={() => updateAppearance({ gender: 'girl' })}
                        >
                          Menina
                        </button>
                      </div>
                      <span className="opt-label">Tom de pele</span>
                      <div className="swatch-row">
                        {SKIN_TONES.map((s) => (
                          <button
                            key={s.color}
                            type="button"
                            className={`color-swatch${appearance.skinTone === s.color ? ' active' : ''}`}
                            style={{ backgroundColor: s.color }}
                            title={s.label}
                            onClick={() => updateAppearance({ skinTone: s.color })}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {customTab === 'hair' && (
                    <div className="opt-section">
                      <span className="opt-label">Estilo de cabelo 3D</span>
                      <div className="choice-grid">
                        {HAIR_STYLES.map((h) => (
                          <button
                            key={h.id}
                            type="button"
                            className={`choice-btn${appearance.hairStyle === h.id ? ' active' : ''}`}
                            onClick={() => updateAppearance({ hairStyle: h.id })}
                          >
                            {h.label}
                          </button>
                        ))}
                      </div>
                      <span className="opt-label">Cor do cabelo</span>
                      <div className="swatch-row">
                        {HAIR_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            className={`color-swatch${appearance.hairColor === c ? ' active' : ''}`}
                            style={{ backgroundColor: c }}
                            onClick={() => updateAppearance({ hairColor: c })}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {customTab === 'outfit' && (
                    <div className="opt-section">
                      <span className="opt-label">Estilo da roupa</span>
                      <div className="choice-grid">
                        {OUTFIT_STYLES.map((o) => (
                          <button
                            key={o.id}
                            type="button"
                            className={`choice-btn${appearance.outfitStyle === o.id ? ' active' : ''}`}
                            onClick={() => updateAppearance({ outfitStyle: o.id })}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                      <span className="opt-label">Cor da roupa</span>
                      <div className="swatch-row">
                        {OUTFIT_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            className={`color-swatch${appearance.outfitColor === c ? ' active' : ''}`}
                            style={{ backgroundColor: c }}
                            onClick={() => updateAppearance({ outfitColor: c })}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {customTab === 'acc' && (
                    <div className="opt-section">
                      <span className="opt-label">Acessórios 3D</span>
                      <div className="choice-grid">
                        <button
                          type="button"
                          className={`choice-btn${appearance.backpack ? ' active' : ''}`}
                          onClick={() =>
                            updateAppearance({ backpack: !appearance.backpack })
                          }
                        >
                          Mochila: {appearance.backpack ? 'SIM' : 'NÃO'}
                        </button>
                        <button
                          type="button"
                          className={`choice-btn${appearance.glasses ? ' active' : ''}`}
                          onClick={() =>
                            updateAppearance({ glasses: !appearance.glasses })
                          }
                        >
                          Óculos: {appearance.glasses ? 'SIM' : 'NÃO'}
                        </button>
                        <button
                          type="button"
                          className={`choice-btn${appearance.scarf ? ' active' : ''}`}
                          onClick={() =>
                            updateAppearance({ scarf: !appearance.scarf })
                          }
                        >
                          Cachecol: {appearance.scarf ? 'SIM' : 'NÃO'}
                        </button>
                      </div>
                      <span className="opt-label">Cabeça</span>
                      <div className="choice-grid">
                        {HEADGEAR_STYLES.map((hg) => (
                          <button
                            key={hg.id}
                            type="button"
                            className={`choice-btn${appearance.headgear === hg.id ? ' active' : ''}`}
                            onClick={() => updateAppearance({ headgear: hg.id })}
                          >
                            {hg.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {customTab === 'eyes' && (
                    <div className="opt-section">
                      <span className="opt-label">Estilo dos olhos</span>
                      <div className="choice-grid">
                        {EYE_STYLES.map((es) => (
                          <button
                            key={es.id}
                            type="button"
                            className={`choice-btn${appearance.eyeStyle === es.id ? ' active' : ''}`}
                            onClick={() => updateAppearance({ eyeStyle: es.id })}
                          >
                            {es.label}
                          </button>
                        ))}
                      </div>
                      <span className="opt-label">Cor dos olhos</span>
                      <div className="swatch-row">
                        {EYE_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            className={`color-swatch${appearance.eyeColor === c ? ' active' : ''}`}
                            style={{ backgroundColor: c }}
                            onClick={() => updateAppearance({ eyeColor: c })}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {customTab === 'face' && (
                    <div className="opt-section">
                      <span className="opt-label">Expressão / Boca</span>
                      <div className="choice-grid">
                        {MOUTH_STYLES.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className={`choice-btn${appearance.mouthStyle === m.id ? ' active' : ''}`}
                            onClick={() => updateAppearance({ mouthStyle: m.id })}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                      <span className="opt-label">Detalhes do rosto</span>
                      <div className="choice-grid">
                        <button
                          type="button"
                          className={`choice-btn${appearance.blush ? ' active' : ''}`}
                          onClick={() =>
                            updateAppearance({ blush: !appearance.blush })
                          }
                        >
                          Bochecha: {appearance.blush ? 'SIM' : 'NÃO'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {screen === 'opt' && renderOptionsScreen()}
            {screen === 'ctl' && renderControlsScreen()}
          </div>

          <div id="foot">
            <span>Minecraft 2</span>
            <span>Alpha 0.1</span>
          </div>
        </div>
      )}
    </>
  );
}
