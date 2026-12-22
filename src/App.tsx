import { useCallback, useEffect, useRef, useState } from 'react';
import { VoxelLogo } from './components/VoxelLogo';
import { createGameEngine, type GameEngine } from './game/engine';
import {
  BLOCK_NAMES,
  CAMERA_MODE_LABELS,
  type CameraMode,
  type GameOptions,
  type HoldSlot,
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

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const stickRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const stickPointerId = useRef<number | null>(null);
  const newWorldTimer = useRef<number | null>(null);

  const [opt, setOpt] = useState<GameOptions>(loadOptions);
  const [screen, setScreen] = useState<'main' | 'opt' | 'ctl'>('main');
  const [inMenu, setInMenu] = useState(true);
  const [started, setStarted] = useState(false);
  const [panoReady, setPanoReady] = useState(false);
  const [hold, setHold] = useState<HoldSlot>(0);
  const [cameraMode, setCameraMode] = useState<CameraMode>('third');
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
    const engine = createGameEngine(canvas, opt, {
      onPanoReady: () => setPanoReady(true),
      onActiveChange: (isActive) => {
        if (isActive) setInMenu(false);
      },
      onMenuOpen: () => {
        setInMenu(true);
        setScreen('main');
        setSplash(SPLASH_TEXTS[(Math.random() * SPLASH_TEXTS.length) | 0]);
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

  const updateOpt = useCallback((patch: Partial<GameOptions>) => {
    setOpt((prev) => {
      const next = { ...prev, ...patch };
      saveOptions(next);
      engineRef.current?.updateOptions(next);
      return next;
    });
  }, []);

  const handlePlay = () => {
    if (!panoReady) return;
    setStarted(true);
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

  const activeSwatch =
    SLOT_SWATCHES.find((s) => s.slot === hold) || SLOT_SWATCHES[4];

  return (
    <>
      <canvas id="worldCanvas" ref={canvasRef} />

      {!inMenu && underwater && <div id="uw" />}
      {!inMenu && opt.fps && fpsText && <div id="fps">{fpsText}</div>}
      {!inMenu && cameraMode !== 'front' && <div id="cross" />}

      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 text-center text-xs text-white p-6">
          Contexto WebGL perdido. Restaurando renderização...
        </div>
      )}

      {!inMenu && !isTouch && (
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

      {!inMenu && isTouch && (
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
            aria-label="Abrir menu"
            onClick={() => engineRef.current?.openMenu()}
          >
            II
          </button>
        </div>
      )}

      {inMenu && (
        <div
          id="ov"
          className={`${panoReady ? 'ready' : ''} ${screen !== 'main' ? 'sub' : ''}`}
        >
          <div id="shade" />
          <div id="mwrap">
            <VoxelLogo splash={splash} />

            {screen === 'main' && (
              <div className="scr" id="s-main">
                <button
                  type="button"
                  className="mb big"
                  id="bPlay"
                  onClick={handlePlay}
                >
                  {started ? 'Continuar' : 'Jogar'}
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
            )}

            {screen === 'opt' && (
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
            )}

            {screen === 'ctl' && (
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
                    <b>Esc</b>menu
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
            )}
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
