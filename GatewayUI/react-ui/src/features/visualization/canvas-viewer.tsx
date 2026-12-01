import React, { Suspense, useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from "react";
import { useOnClickOutside } from "../../app/common/hooks/useOnClickOutside";
import { FiChevronDown } from "react-icons/fi";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bounds, OrbitControls, useProgress } from "@react-three/drei";
import { PCFSoftShadowMap} from "three";
import * as THREE from "three";
import Model from "./model";
import { CANVAS_CAMERA_PROPS, CAMERA_DISTANCE_FACTOR, applyCameraFraming } from "./camera-config";
import { AxesBounds, AxesLayer, AxesSettings, CaptureRegistrar, DEFAULT_AXES_SETTINGS } from "./axes-overlay";

// Error boundary to catch R3F reconciliation errors (e.g. Canvas root not ready)
class CanvasErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; errorMessage: string | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, errorMessage: error.message };
  }

  componentDidCatch(error: Error) {
    console.error("[CanvasViewer] Render error:", error.message);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="absolute inset-0 flex items-center justify-center bg-gray-50">
          <div className="text-center p-6 max-w-md">
            <p className="text-red-600 font-medium mb-2">Failed to load 3D mesh</p>
            <p className="text-gray-500 text-sm mb-4">
              {this.state.errorMessage?.includes("not valid JSON")
                ? "The mesh file appears to be corrupt or empty."
                : this.state.errorMessage ?? "An unexpected error occurred."}
            </p>
            <button
              onClick={() => this.setState({ hasError: false, errorMessage: null })}
              className="px-4 py-2 text-sm border rounded hover:bg-gray-100"
            >
              Retry
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface DomainMeshProps {
  url: string;
  category: number;
  visible: boolean;
  hiddenIds: Set<string>;
  selectedEntity: { id: string; mesh: THREE.Mesh } | null;
  onEntityClick: (category: number, id: string, mesh: THREE.Mesh) => void;
  onEntityRightClick: (category: number, id: string, mesh: THREE.Mesh) => void;
  opacity?: number;
	color?: string;
	dimmed?: boolean;
  slicingActive?: boolean;
  sliceXThreshold?: number | null;
	dimmedOptions?: {
		color?: string;
		opacity?: number;
	};
  debugMode?: boolean;
  diameterValues?: number[];
  idToIndex?: Record<string, number>;
  colorOverrideMap?: Record<string, string> | null;
  onEntityIdsLoaded?: (ids: string[]) => void;
}

interface CanvasViewerProps {
  meshes: DomainMeshProps[];
  onSliceBoundsComputed?: (bounds: { min: THREE.Vector3; max: THREE.Vector3 }) => void;
  onCanvasCreated?: (canvas: HTMLCanvasElement) => void;
  zUp?: boolean;
  onToggleZUp?: () => void;
  axesSettings?: AxesSettings;
  onAxesSettingsChange?: (settings: AxesSettings) => void;
}

export interface CanvasViewerHandle {
  resetCamera: () => { position: THREE.Vector3; target: THREE.Vector3 } | null;
  restoreCamera: (position: THREE.Vector3, target: THREE.Vector3) => void;
  /** Renders at `multiplier` × screen resolution with the axes overlay composited in. */
  captureImage: (multiplier?: number) => Promise<Blob | null>;
}

// JX: camera-following directional light for MATLAB-like lighting
const CamLight: React.FC = () => {
  const lightRef = useRef<THREE.DirectionalLight>(null);
  useFrame(({ camera }) => {
    if (lightRef.current) {
      lightRef.current.position.copy(camera.position);
    }
  });
  return <directionalLight ref={lightRef} intensity={1} castShadow color="white" />;
};

// 4/27 JacklynX changed - reads camera position and emits it so the overlay can display it
interface CameraTrackerProps {
  onPosChange: (x: number, y: number, z: number) => void;
  onZoomChange: (zoom: number) => void;
  controlsRef: React.RefObject<any>;
  initialDistance: number;
}
const CameraTracker: React.FC<CameraTrackerProps> = ({ onPosChange, onZoomChange, controlsRef, initialDistance }) => {
  useFrame(({ camera }) => {
    onPosChange(
      parseFloat(camera.position.x.toFixed(1)),
      parseFloat(camera.position.y.toFixed(1)),
      parseFloat(camera.position.z.toFixed(1)),
    );
    if (controlsRef.current && initialDistance > 0) {
      const dist = camera.position.distanceTo(controlsRef.current.target);
      const zoom = Math.round((initialDistance / dist) * 100);
      onZoomChange(zoom);
    }
  });
  return null;
};

// 4/27 JacklynX changed - SVG XYZ axis indicator that rotates with the camera
interface AxesIndicatorProps {
  controlsRef: React.RefObject<any>;
}
const AxesIndicator: React.FC<AxesIndicatorProps> = ({ controlsRef }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const size = 80;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    const axes = [
      { dir: new THREE.Vector3(1, 0, 0), color: '#e74c3c', label: 'X' },
      { dir: new THREE.Vector3(0, 1, 0), color: '#2ecc71', label: 'Y' },
      { dir: new THREE.Vector3(0, 0, 1), color: '#3498db', label: 'Z' },
    ];

    const draw = () => {
      ctx.clearRect(0, 0, size, size);
      if (!controlsRef.current) { animRef.current = requestAnimationFrame(draw); return; }

      const camera = controlsRef.current.object as THREE.Camera;
      const cx = size / 2, cy = size / 2, len = 28;

      // Project each axis direction using camera's view matrix
      const projected = axes.map(({ dir, color, label }) => {
        const v = dir.clone().applyQuaternion(camera.quaternion.clone().invert());
        return { x: cx + v.x * len, y: cy - v.y * len, color, label, z: v.z };
      }).sort((a, b) => a.z - b.z); // back to front

      // Draw axes back to front
      projected.forEach(({ x, y, color, label }) => {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(x, y);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Draw arrowhead
        const angle = Math.atan2(y - cy, x - cx);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 7 * Math.cos(angle - 0.4), y - 7 * Math.sin(angle - 0.4));
        ctx.lineTo(x - 7 * Math.cos(angle + 0.4), y - 7 * Math.sin(angle + 0.4));
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();

        // Label
        ctx.fillStyle = color;
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x + (x - cx) * 0.3, y + (y - cy) * 0.3);
      });

      animRef.current = requestAnimationFrame(draw);
    };

    draw();
    return () => cancelAnimationFrame(animRef.current);
  }, [controlsRef]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: 80, height: 80, display: 'block' }}
      title="XYZ axis orientation"
    />
  );
};

// Publication axes controls (shown in the expanded camera options panel)
const AxesOptions: React.FC<{ settings: AxesSettings; onChange: (s: AxesSettings) => void }> = ({ settings, onChange }) => {
  const set = (patch: Partial<AxesSettings>) => onChange({ ...settings, ...patch });
  return (
    <div className="mt-3 pt-2 border-t border-gray-300 space-y-2">
      <label className="flex gap-1.5 items-center cursor-pointer">
        <input type="checkbox" checked={settings.show} onChange={e => set({ show: e.target.checked })} />
        <span className="font-semibold">Show axes</span>
      </label>
      {settings.show && (
        <>
          <label className="flex gap-1.5 items-center cursor-pointer">
            <input type="checkbox" checked={settings.showBox} onChange={e => set({ showBox: e.target.checked })} />
            <span>Box outline</span>
          </label>
          <div className="flex gap-1.5 items-center">
            <span className="w-16">Font</span>
            <input
              type="number" min={8} max={48} value={settings.fontSize}
              onChange={e => { const n = parseFloat(e.target.value); if (n > 0) set({ fontSize: n }); }}
              className="w-14 bg-transparent border-b border-gray-300 text-center outline-none"
            />
            <span>px</span>
          </div>
          <div className="flex gap-1.5 items-center">
            <span className="w-16">Unit</span>
            <input
              type="text" value={settings.unitLabel}
              onChange={e => set({ unitLabel: e.target.value })}
              className="w-14 bg-transparent border-b border-gray-300 text-center outline-none"
            />
          </div>
          <div className="flex gap-1.5 items-center" title="Display units per mesh unit (mesh coordinates are normally already in µm)">
            <span className="w-16">Scale</span>
            <input
              type="number" step="any" value={settings.unitScale}
              onChange={e => { const n = parseFloat(e.target.value); if (n > 0) set({ unitScale: n }); }}
              className="w-14 bg-transparent border-b border-gray-300 text-center outline-none"
            />
            <span>×</span>
          </div>
        </>
      )}
    </div>
  );
};

// 4/27 JacklynX changed - camera position overlay: SVG axes + coordinate inputs
interface CameraControlPanelProps {
  controlsRef: React.RefObject<any>;
  livePos: { x: number; y: number; z: number };
  liveZoom: number;
  initialDistance: number;
  zUp: boolean;
  onToggleZUp: () => void;
  axesSettings: AxesSettings;
  onAxesSettingsChange?: (settings: AxesSettings) => void;
}

const CameraControlPanel: React.FC<CameraControlPanelProps> = ({ controlsRef, livePos, liveZoom, initialDistance, zUp, onToggleZUp, axesSettings, onAxesSettingsChange }) => {
  const [editingAxis, setEditingAxis] = useState<'x' | 'y' | 'z' | 'zoom' | null>(null);
  const [editValue, setEditValue] = useState('');
  const editingRef = useRef(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useOnClickOutside(panelRef, () => setOptionsOpen(false));

  // Flush a position change through OrbitControls by temporarily disabling
  // damping so the controls snapshot the new state instead of interpolating.
  const flushControls = useCallback(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const wasDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = wasDamping;
  }, [controlsRef]);

  const applyEdit = useCallback((axis: 'x' | 'y' | 'z', val: string) => {
    if (!controlsRef.current) return;
    const n = parseFloat(val);
    if (isNaN(n)) return;
    const camera = controlsRef.current.object;
    const pos = camera.position.clone();
    pos[axis] = n;
    camera.position.copy(pos);
    camera.updateProjectionMatrix();
    flushControls();
  }, [controlsRef, flushControls]);

  const applyZoomEdit = useCallback((val: string) => {
    if (!controlsRef.current || initialDistance <= 0) return;
    const zoomPct = parseFloat(val);
    if (isNaN(zoomPct) || zoomPct <= 0) return;
    // zoom% = (initialDistance / distance) * 100  →  distance = initialDistance * 100 / zoom%
    const newDist = initialDistance * 100 / zoomPct;
    const camera = controlsRef.current.object;
    const target = controlsRef.current.target as THREE.Vector3;
    const direction = camera.position.clone().sub(target).normalize();
    camera.position.copy(target.clone().add(direction.multiplyScalar(newDist)));
    camera.updateProjectionMatrix();
    flushControls();
  }, [controlsRef, initialDistance, flushControls]);

  const handleBlur = (axis: 'x' | 'y' | 'z' | 'zoom') => {
    if (axis === 'zoom') {
      applyZoomEdit(editValue);
    } else {
      applyEdit(axis, editValue);
    }
    setEditingAxis(null);
    editingRef.current = false;
  };

  const handleKeyDown = (e: React.KeyboardEvent, axis: 'x' | 'y' | 'z' | 'zoom') => {
    if (e.key === 'Enter') {
      if (axis === 'zoom') { applyZoomEdit(editValue); } else { applyEdit(axis, editValue); }
      setEditingAxis(null);
      editingRef.current = false;
    }
    if (e.key === 'Escape') { setEditingAxis(null); editingRef.current = false; }
  };

  const startEdit = (axis: 'x' | 'y' | 'z' | 'zoom') => {
    editingRef.current = true;
    setEditValue(axis === 'zoom' ? liveZoom.toString() : livePos[axis].toString());
    setEditingAxis(axis);
  };

  return (
    <div
      ref={panelRef}
      className={`absolute bottom-4 z-10 select-none left-8 md:left-8 max-md:right-6 max-md:left-auto flex flex-col transition-all ${
        optionsOpen ? 'bg-white bg-opacity-80 shadow-lg rounded-xl p-4 w-64 items-start' : 'items-center'
      }`}
      onMouseDown={e => e.stopPropagation()}
    >
      {optionsOpen && (
        <div className="flex items-center justify-between w-full border-b border-gray-300 pb-2 mb-2">
          <span className="text-sm font-semibold text-gray-800">Camera Options</span>
        </div>
      )}

      <div className={optionsOpen ? 'flex items-start gap-3' : ''}>
        <AxesIndicator controlsRef={controlsRef} />
        <div
          className={`flex gap-2 font-mono leading-none ${optionsOpen ? 'text-sm text-gray-700 mt-4' : 'mt-0.5 text-gray-400'}`}
          style={optionsOpen ? undefined : { fontSize: '10px' }}
        >
          {(['x', 'y', 'z'] as const).map(axis => (
            <div key={axis} className="flex flex-col items-center tabular-nums">
              <span className="uppercase font-semibold">{axis}</span>
              {editingAxis === axis ? (
                <input
                  autoFocus
                  type="number"
                  value={editValue}
                  onChange={e => setEditValue(e.target.value)}
                  onBlur={() => handleBlur(axis)}
                  onKeyDown={e => handleKeyDown(e, axis)}
                  className={`bg-transparent border-b border-gray-300 font-mono text-gray-500 text-center outline-none px-0 py-0 appearance-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${optionsOpen ? 'w-14 text-sm' : 'w-10'}`}
                  style={optionsOpen ? undefined : { fontSize: '10px' }}
                />
              ) : (
                <span
                  className="cursor-text hover:text-gray-500 transition-colors"
                  onClick={() => startEdit(axis)}
                >{Math.abs(livePos[axis]) >= 100 ? Math.round(livePos[axis]) : livePos[axis].toFixed(1)}</span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Expanded options: divider + zoom + up toggle */}
      {optionsOpen && (
        <div className="w-full text-sm text-gray-700 mt-2">
          {/* Zoom percentage control */}
          <div className="flex gap-1.5 items-center whitespace-nowrap">
            <span className="font-semibold" title="Zoom level (100% = default fit)">Zoom</span>
            {editingAxis === 'zoom' ? (
              <>
                <input
                  autoFocus
                  type="number"
                  value={editValue}
                  onChange={e => setEditValue(e.target.value)}
                  onBlur={() => handleBlur('zoom')}
                  onKeyDown={e => handleKeyDown(e, 'zoom')}
                  className="w-16 bg-transparent border-b border-gray-300 text-sm text-gray-700 text-center outline-none px-0 py-0 appearance-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span>%</span>
              </>
            ) : (
              <span
                className="cursor-text hover:text-gray-500 transition-colors tabular-nums"
                onClick={() => startEdit('zoom')}
                title="Zoom level — click to edit (100% = default fit, higher = closer)"
              >{liveZoom}%</span>
            )}
          </div>
          {/* Up toggle */}
          <div className="flex gap-1.5 items-center mt-2">
            <span className="font-semibold">Up</span>
            <button
              onClick={onToggleZUp}
              className="px-2 py-0.5 rounded text-sm text-gray-700 hover:text-gray-900 transition-colors cursor-pointer"
              title="Toggle Y-up / Z-up"
            >
              {zUp ? 'Z' : 'Y'}
            </button>
          </div>
          {onAxesSettingsChange && (
            <AxesOptions settings={axesSettings} onChange={onAxesSettingsChange} />
          )}
        </div>
      )}

      {!optionsOpen && (
        <button
          className="mt-2 px-2 py-0.5 rounded-md border border-gray-300 bg-white bg-opacity-90 text-gray-500 hover:text-gray-700 hover:border-gray-400 transition-colors cursor-pointer font-mono flex items-center gap-0.5"
          style={{ fontSize: '10px' }}
          onClick={() => setOptionsOpen(true)}
        >
          More options <FiChevronDown size={10} />
        </button>
      )}
    </div>
  );
};

const CanvasViewer = forwardRef<CanvasViewerHandle, CanvasViewerProps>(({ meshes, onSliceBoundsComputed, onCanvasCreated, zUp = false, onToggleZUp, axesSettings = DEFAULT_AXES_SETTINGS, onAxesSettingsChange }, ref) => {
  const [combinedCenter, ] = useState<THREE.Vector3 | null>(null);
  const [, setParticleCenters] = useState<THREE.Vector3[]>([]);
  const [particleBounds, setParticleBounds] = useState<{ min: THREE.Vector3; max: THREE.Vector3 } | null>(null);
  const { active } = useProgress();
  const isLoaderActive = active;
  const [loadingCount, ] = useState(0);
  const controlsRef = useRef<any>(null);
  const hasSetCamera = useRef(false);
  const [livePos, setLivePos] = useState({ x: 0, y: 0, z: 0 });
  const [liveZoom, setLiveZoom] = useState(100);
  const initialFramingRef = useRef<{ center: THREE.Vector3; size: number } | null>(null);
  const [initialDistance, setInitialDistance] = useState(0);
  const [sceneBounds, setSceneBounds] = useState<AxesBounds | null>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const captureFnRef = useRef<((multiplier: number) => Promise<Blob | null>) | null>(null);
  const registerCapture = useCallback((fn: (multiplier: number) => Promise<Blob | null>) => {
    captureFnRef.current = fn;
  }, []);

  useEffect(() => {
    if (!particleBounds || !onSliceBoundsComputed) return;
    onSliceBoundsComputed({ min: particleBounds.min.clone(), max: particleBounds.max.clone() });
  }, [particleBounds, onSliceBoundsComputed]);

  const handleModelLoad = useCallback((scene: THREE.Object3D, center: THREE.Vector3, size: number, category: number, bounds: { min: THREE.Vector3; max: THREE.Vector3 }) => {
    if (!controlsRef.current) return;
    if (bounds) {
      // Union of every loaded mesh's bounds drives the publication axes box.
      setSceneBounds(prev => {
        const min = bounds.min.clone();
        const max = bounds.max.clone();
        if (prev) { min.min(prev.min); max.max(prev.max); }
        if (prev && prev.min.equals(min) && prev.max.equals(max)) return prev;
        return { min, max };
      });
    }
    if (category === 0 && bounds) {
      setParticleCenters([center]);
      setParticleBounds(bounds);
    }
    if (hasSetCamera.current) return;

    initialFramingRef.current = { center: center.clone(), size };
    setInitialDistance(size * CAMERA_DISTANCE_FACTOR);
    applyCameraFraming(controlsRef.current.object, center, size);

    controlsRef.current.target.copy(center);
    controlsRef.current.update();
    hasSetCamera.current = true;
  }, []);

  useImperativeHandle(ref, () => ({
    resetCamera: () => {
      if (!controlsRef.current || !initialFramingRef.current) return null;
      const camera = controlsRef.current.object;
      const prevPosition = camera.position.clone();
      const prevTarget = controlsRef.current.target.clone();

      const { center, size } = initialFramingRef.current;
      applyCameraFraming(camera, center, size);
      controlsRef.current.target.copy(center);
      controlsRef.current.update();

      return { position: prevPosition, target: prevTarget };
    },
    restoreCamera: (position: THREE.Vector3, target: THREE.Vector3) => {
      if (!controlsRef.current) return;
      const camera = controlsRef.current.object;
      camera.position.copy(position);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      controlsRef.current.target.copy(target);
      controlsRef.current.update();
    },
    captureImage: async (multiplier = 1) => {
      if (!captureFnRef.current) return null;
      return captureFnRef.current(multiplier);
    },
  }), []);

  // Switch camera up vector for Y-up vs Z-up and reframe
  useEffect(() => {
    if (!controlsRef.current || !initialFramingRef.current) return;
    const camera = controlsRef.current.object;
    const newUp = zUp ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    camera.up.copy(newUp);

    const { center, size } = initialFramingRef.current;
    applyCameraFraming(camera, center, size);
    controlsRef.current.target.copy(center);
    controlsRef.current.update();
  }, [zUp]);

  const isRendering = isLoaderActive || loadingCount > 0;

  return (
    <CanvasErrorBoundary>
      {isRendering && (
        <div className="absolute inset-0 z-40 flex items-center justify-center pointer-events-none">
          <div className="rounded-md bg-white bg-opacity-90 p-3 shadow">
            <div className="flex items-center gap-2">
              <svg className="animate-spin h-5 w-5 text-gray-600" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
              </svg>
              <div className="text-gray-700 text-sm">Rendering…</div>
            </div>
          </div>
        </div>
      )}
      <Canvas
        shadows
        camera={CANVAS_CAMERA_PROPS}
        gl={{
          preserveDrawingBuffer: true,
          toneMapping: THREE.NoToneMapping,
          shadowMapType: PCFSoftShadowMap,
        }}
        onCreated={({ gl }) => {
          gl.shadowMap.enabled = true;
          gl.shadowMap.type = PCFSoftShadowMap;
          // Block regular scroll-wheel zoom; allow trackpad pinch (ctrlKey) and Ctrl+scroll
          const el = gl.domElement;
          el.addEventListener('wheel', (e) => {
            if (!e.ctrlKey) e.stopPropagation();
          }, { capture: true });
          onCanvasCreated?.(gl.domElement);
        }}
      >
        <color attach="background" args={["white"]} />
        <ambientLight intensity={0.3} />
        <CamLight />
        <CameraTracker
          onPosChange={(x, y, z) => setLivePos({ x, y, z })}
          onZoomChange={setLiveZoom}
          controlsRef={controlsRef}
          initialDistance={initialDistance}
        />
        <Suspense fallback={null}>
          <Bounds>
            {meshes.map((meshProps, idx) => (
              <group key={meshProps.url ?? idx}>
                {meshProps.debugMode && <axesHelper args={[100]} />}
                <Model
                  key={idx}
                  url={meshProps.url}
                  category={meshProps.category}
                  visible={meshProps.visible}
                  hiddenIds={meshProps.hiddenIds}
                  selectedEntity={meshProps.selectedEntity}
                  combinedCenter={combinedCenter ?? new THREE.Vector3()}
                  onEntityClick={meshProps.onEntityClick}
                  onEntityRightClick={meshProps.onEntityRightClick}
                  opacity={meshProps.opacity}
                  color={meshProps.color}
                  dimmed={meshProps.dimmed ?? false}
                  dimmedOptions={meshProps.dimmedOptions}
                  debugMode={meshProps.debugMode}
                  onLoad={handleModelLoad}
                  slicingActive={meshProps.slicingActive}
                  sliceXThreshold={meshProps.sliceXThreshold}
                  diameterValues={meshProps.diameterValues}
                  idToIndex={meshProps.idToIndex}
                  colorOverrideMap={meshProps.colorOverrideMap}
                  onEntityIdsLoaded={meshProps.onEntityIdsLoaded}
                />
              </group>
            ))}
          </Bounds>
        </Suspense>
        <OrbitControls ref={controlsRef} enableDamping dampingFactor={0.1}/>
        <AxesLayer bounds={sceneBounds} settings={axesSettings} zUp={zUp} overlayRef={overlayRef} />
        <CaptureRegistrar register={registerCapture} bounds={sceneBounds} settings={axesSettings} zUp={zUp} />
      </Canvas>
      {/* 2D overlay for axis lines, ticks and labels (composited into screenshots) */}
      <canvas
        ref={overlayRef}
        className="absolute inset-0 pointer-events-none"
        style={{ width: '100%', height: '100%' }}
      />

      {/* 4/27 JacklynX changed - SVG axes indicator + coordinate inputs, bottom-left */}
      <CameraControlPanel controlsRef={controlsRef} livePos={livePos} liveZoom={liveZoom} initialDistance={initialDistance} zUp={zUp} onToggleZUp={onToggleZUp ?? (() => {})} axesSettings={axesSettings} onAxesSettingsChange={onAxesSettingsChange} />
    </CanvasErrorBoundary>
  );
});

export default CanvasViewer;
