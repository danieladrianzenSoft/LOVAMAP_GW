import React, { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

// Publication-style (MATLAB-like) axes for the 3D viewer.
//
// Split into two layers:
//  - The bounding-box outline is real 3D geometry (depth-tested), so edges
//    behind the mesh are correctly hidden.
//  - Axis lines, ticks, tick labels and axis titles are drawn on a 2D canvas
//    overlay in screen space, so text stays crisp and at a fixed pixel size
//    regardless of zoom. The axes always sit on outer box edges, which are
//    never occluded by geometry inside the box, so drawing them on top is
//    correct.
//
// Screenshots composite the WebGL canvas and the overlay (see captureComposite).

export interface AxesSettings {
	show: boolean;
	showBox: boolean;
	fontSize: number;        // CSS px at 1x export
	unitLabel: string;       // e.g. "µm"
	unitScale: number;       // display units per mesh unit
}

export const DEFAULT_AXES_SETTINGS: AxesSettings = {
	show: false,
	showBox: true,
	fontSize: 16,
	unitLabel: "µm",
	unitScale: 1,
};

export interface AxesBounds {
	min: THREE.Vector3;
	max: THREE.Vector3;
}

const AXIS_NAMES = ["x", "y", "z"] as const;
const TEXT_COLOR = "#222222";
const LINE_COLOR = "#444444";
const BOX_COLOR = "#c8c8c8";
const FONT_FAMILY = "Arial, Helvetica, sans-serif";

// ---------------------------------------------------------------------------
// Tick generation

function niceStep(range: number, targetTicks: number): number {
	if (range <= 0 || !isFinite(range)) return 1;
	const rough = range / targetTicks;
	const pow = Math.pow(10, Math.floor(Math.log10(rough)));
	const frac = rough / pow;
	const nice = frac < 1.5 ? 1 : frac < 3 ? 2 : frac < 7 ? 5 : 10;
	return nice * pow;
}

function formatTick(value: number, step: number): string {
	const decimals = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step)));
	return value.toFixed(decimals);
}

/** Tick values in display units, relative to the box minimum (origin = 0). Zero is
 *  omitted because it would collide with the other axes at the shared corner. */
function computeTicks(extentDisplay: number): { values: number[]; step: number } {
	const step = niceStep(extentDisplay, 4);
	const values: number[] = [];
	for (let v = step; v <= extentDisplay + step * 1e-6; v += step) values.push(v);
	return { values, step };
}

// ---------------------------------------------------------------------------
// Edge selection

interface AxisEdge {
	axis: 0 | 1 | 2;
	start: THREE.Vector3;   // at the axis minimum
	end: THREE.Vector3;     // at the axis maximum
}

/** Picks the three box edges to carry the axes, based on where the camera is.
 *  Horizontal axes run along the bottom face on the edges nearest the camera;
 *  the vertical axis uses whichever side vertical edge is further left on screen. */
function pickEdges(bounds: AxesBounds, camera: THREE.Camera, zUp: boolean, cssW: number): AxisEdge[] {
	const up = zUp ? 2 : 1;
	const [a, b] = ([0, 1, 2] as const).filter(i => i !== up) as (0 | 1 | 2)[];
	const min = bounds.min, max = bounds.max;
	const center = min.clone().add(max).multiplyScalar(0.5);
	const camPos = camera.position;

	const near = (i: number) => (camPos.getComponent(i) > center.getComponent(i) ? max : min).getComponent(i);
	const far = (i: number) => (camPos.getComponent(i) > center.getComponent(i) ? min : max).getComponent(i);

	const point = (vals: Record<number, number>) => new THREE.Vector3(vals[0], vals[1], vals[2]);
	const bottom = min.getComponent(up);

	const edgeA: AxisEdge = {
		axis: a,
		start: point({ [a]: min.getComponent(a), [b]: near(b), [up]: bottom }),
		end: point({ [a]: max.getComponent(a), [b]: near(b), [up]: bottom }),
	};
	const edgeB: AxisEdge = {
		axis: b,
		start: point({ [b]: min.getComponent(b), [a]: near(a), [up]: bottom }),
		end: point({ [b]: max.getComponent(b), [a]: near(a), [up]: bottom }),
	};

	// Candidate vertical edges: the two "side" corners (one near, one far coordinate).
	const candidates = [
		{ [a]: near(a), [b]: far(b) },
		{ [a]: far(a), [b]: near(b) },
	];
	let best = candidates[0];
	let bestX = Infinity;
	for (const c of candidates) {
		const p = point({ ...c, [up]: bottom }).project(camera);
		const sx = (p.x + 1) / 2 * cssW;
		if (sx < bestX) { bestX = sx; best = c; }
	}
	const edgeUp: AxisEdge = {
		axis: up as 0 | 1 | 2,
		start: point({ ...best, [up]: min.getComponent(up) }),
		end: point({ ...best, [up]: max.getComponent(up) }),
	};

	return [edgeA, edgeB, edgeUp];
}

// ---------------------------------------------------------------------------
// 2D drawing

function toScreen(v: THREE.Vector3, camera: THREE.Camera, w: number, h: number): THREE.Vector2 {
	const p = v.clone().project(camera);
	return new THREE.Vector2((p.x + 1) / 2 * w, (1 - p.y) / 2 * h);
}

/** Draws "x (µm)" with the unit in italics, centred on (x, y). */
function drawAxisTitle(
	ctx: CanvasRenderingContext2D,
	name: string,
	unit: string,
	x: number,
	y: number,
	fontSize: number,
	rotate: boolean,
) {
	const regular = `${fontSize}px ${FONT_FAMILY}`;
	const italic = `italic ${fontSize}px ${FONT_FAMILY}`;
	const parts: { text: string; font: string }[] = unit
		? [{ text: `${name} (`, font: regular }, { text: unit, font: italic }, { text: ")", font: regular }]
		: [{ text: name, font: regular }];

	const widths = parts.map(p => { ctx.font = p.font; return ctx.measureText(p.text).width; });
	const total = widths.reduce((s, w) => s + w, 0);

	ctx.save();
	ctx.translate(x, y);
	if (rotate) ctx.rotate(-Math.PI / 2);
	ctx.textBaseline = "middle";
	ctx.textAlign = "left";
	let cursor = -total / 2;
	parts.forEach((p, i) => {
		ctx.font = p.font;
		ctx.fillText(p.text, cursor, 0);
		cursor += widths[i];
	});
	ctx.restore();
}

/**
 * Draws the axes onto a 2D context whose coordinate system is CSS pixels
 * (callers apply any device/export pixel-ratio scaling beforehand).
 */
export function drawAxes(
	ctx: CanvasRenderingContext2D,
	camera: THREE.Camera,
	bounds: AxesBounds,
	settings: AxesSettings,
	zUp: boolean,
	cssW: number,
	cssH: number,
) {
	const fontSize = settings.fontSize;
	const tickLen = Math.max(4, fontSize * 0.4);
	const pad = Math.max(3, fontSize * 0.3);

	const edges = pickEdges(bounds, camera, zUp, cssW);
	const centerScreen = toScreen(bounds.min.clone().add(bounds.max).multiplyScalar(0.5), camera, cssW, cssH);

	ctx.lineWidth = 1;
	ctx.strokeStyle = LINE_COLOR;
	ctx.fillStyle = TEXT_COLOR;
	ctx.lineCap = "square";

	for (const edge of edges) {
		const s0 = toScreen(edge.start, camera, cssW, cssH);
		const s1 = toScreen(edge.end, camera, cssW, cssH);
		const along = s1.clone().sub(s0);
		if (along.lengthSq() < 1) continue; // axis points straight at the camera

		// Screen-space outward normal: perpendicular to the edge, away from the box centre.
		const normal = new THREE.Vector2(-along.y, along.x).normalize();
		const mid = s0.clone().add(s1).multiplyScalar(0.5);
		if (normal.dot(mid.clone().sub(centerScreen)) < 0) normal.negate();

		// Axis line
		ctx.beginPath();
		ctx.moveTo(s0.x, s0.y);
		ctx.lineTo(s1.x, s1.y);
		ctx.stroke();

		// Ticks + labels
		const axisMin = bounds.min.getComponent(edge.axis);
		const extent = bounds.max.getComponent(edge.axis) - axisMin;
		const { values, step } = computeTicks(extent * settings.unitScale);

		ctx.font = `${fontSize}px ${FONT_FAMILY}`;
		ctx.textAlign = normal.x < -0.35 ? "right" : normal.x > 0.35 ? "left" : "center";
		ctx.textBaseline = normal.y > 0.35 ? "top" : normal.y < -0.35 ? "bottom" : "middle";

		let maxLabelWidth = 0;
		for (const v of values) {
			const t = (v / settings.unitScale) / extent;
			const p = s0.clone().lerp(s1, t);
			const tickEnd = p.clone().addScaledVector(normal, tickLen);
			ctx.beginPath();
			ctx.moveTo(p.x, p.y);
			ctx.lineTo(tickEnd.x, tickEnd.y);
			ctx.stroke();

			const label = formatTick(v, step);
			maxLabelWidth = Math.max(maxLabelWidth, ctx.measureText(label).width);
			const lp = tickEnd.addScaledVector(normal, pad);
			ctx.fillText(label, lp.x, lp.y);
		}

		// Axis title, pushed out past the tick labels.
		const isVertical = edge.axis === (zUp ? 2 : 1);
		const labelDepth = Math.abs(normal.x) * maxLabelWidth + Math.abs(normal.y) * fontSize;
		const titleOffset = tickLen + pad + labelDepth + pad * 2 + (isVertical ? fontSize * 0.5 : fontSize * 0.6);
		const tp = mid.clone().addScaledVector(normal, titleOffset);
		drawAxisTitle(ctx, AXIS_NAMES[edge.axis], settings.unitLabel, tp.x, tp.y, fontSize * 1.1, isVertical);
	}
}

// ---------------------------------------------------------------------------
// R3F components

interface AxesLayerProps {
	bounds: AxesBounds | null;
	settings: AxesSettings;
	zUp: boolean;
	overlayRef: React.RefObject<HTMLCanvasElement>;
}

/** Lives inside <Canvas>: renders the 3D box outline and keeps the 2D overlay in sync. */
export const AxesLayer: React.FC<AxesLayerProps> = ({ bounds, settings, zUp, overlayRef }) => {
	const { camera, gl } = useThree();

	const boxGeometry = useMemo(() => {
		if (!bounds) return null;
		const size = bounds.max.clone().sub(bounds.min);
		const box = new THREE.BoxGeometry(size.x, size.y, size.z);
		const edges = new THREE.EdgesGeometry(box);
		box.dispose();
		return edges;
	}, [bounds]);
	useEffect(() => () => boxGeometry?.dispose(), [boxGeometry]);

	const boxCenter = useMemo(
		() => bounds ? bounds.min.clone().add(bounds.max).multiplyScalar(0.5) : new THREE.Vector3(),
		[bounds],
	);

	useFrame(() => {
		const overlay = overlayRef.current;
		if (!overlay) return;
		const cssW = gl.domElement.clientWidth;
		const cssH = gl.domElement.clientHeight;
		const ratio = gl.getPixelRatio();
		const pxW = Math.round(cssW * ratio);
		const pxH = Math.round(cssH * ratio);
		if (overlay.width !== pxW || overlay.height !== pxH) {
			overlay.width = pxW;
			overlay.height = pxH;
		}
		const ctx = overlay.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, pxW, pxH);
		if (!settings.show || !bounds) return;
		// OrbitControls has moved the camera this frame, but its world matrix is only
		// refreshed during gl.render — update now so labels don't lag a frame behind.
		camera.updateMatrixWorld();
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		drawAxes(ctx, camera, bounds, settings, zUp, cssW, cssH);
	});

	if (!settings.show || !settings.showBox || !boxGeometry) return null;
	return (
		<lineSegments geometry={boxGeometry} position={boxCenter} renderOrder={1}>
			<lineBasicMaterial color={BOX_COLOR} />
		</lineSegments>
	);
};

interface CaptureRegistrarProps {
	register: (fn: (multiplier: number) => Promise<Blob | null>) => void;
	bounds: AxesBounds | null;
	settings: AxesSettings;
	zUp: boolean;
}

/**
 * Lives inside <Canvas>: exposes a capture function that renders the scene at
 * `multiplier` × the on-screen resolution and composites the axes overlay on top.
 *
 * The on-screen canvas is never resized (that can exceed the browser's max
 * drawing-buffer size, which silently crops the render). Instead the image is
 * rendered as multiplier × multiplier tiles using camera.setViewOffset, each tile
 * at the canvas's normal size, and stitched into a 2D canvas. Everything happens
 * synchronously in one task and the normal view is re-rendered before returning,
 * so the user never sees the intermediate tiles.
 */
export const CaptureRegistrar: React.FC<CaptureRegistrarProps> = ({ register, bounds, settings, zUp }) => {
	const { gl, scene, camera } = useThree();
	const latest = useRef({ bounds, settings, zUp });
	latest.current = { bounds, settings, zUp };

	useEffect(() => {
		register(async (multiplier: number) => {
			const { bounds, settings, zUp } = latest.current;
			const cam = camera as THREE.PerspectiveCamera;
			const canvas = gl.domElement;
			const tileW = canvas.width;
			const tileH = canvas.height;
			const cssW = canvas.clientWidth;
			const cssH = canvas.clientHeight;
			const m = Math.max(1, Math.round(multiplier));
			const fullW = tileW * m;
			const fullH = tileH * m;

			const out = document.createElement("canvas");
			out.width = fullW;
			out.height = fullH;
			const ctx = out.getContext("2d");
			if (!ctx) return null;

			camera.updateMatrixWorld();
			try {
				for (let row = 0; row < m; row++) {
					for (let col = 0; col < m; col++) {
						cam.setViewOffset(fullW, fullH, col * tileW, row * tileH, tileW, tileH);
						gl.render(scene, cam);
						ctx.drawImage(canvas, col * tileW, row * tileH);
					}
				}
			} finally {
				cam.clearViewOffset();
				gl.render(scene, cam);
			}

			if (settings.show && bounds) {
				ctx.setTransform(fullW / cssW, 0, 0, fullH / cssH, 0, 0);
				drawAxes(ctx, cam, bounds, settings, zUp, cssW, cssH);
			}
			return await new Promise<Blob | null>(resolve => out.toBlob(resolve, "image/png"));
		});
	}, [gl, scene, camera, register]);

	return null;
};
