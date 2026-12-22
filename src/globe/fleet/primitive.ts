import { BoundingSphere, Cartesian2, Cartesian3, Matrix4 } from 'cesium';
import type { Theme } from '../../hooks/useTheme';
import { altitudeRgb, ALTITUDE_MAX_FT, type AltitudePalette, type Rgb } from '../../theme/altitude';
import { buildAirframe, buildDistantAirframe, FLOATS_PER_VERTEX, type Airframe } from './airframe';
import { INSTANCE_FLOATS, type Layout } from './layout';
import type { View } from './projection';
import {
  createCommand, createVertexArray, createVertexBuffer,
  type DrawCommand, type FrameState, type GpuBuffer, type GpuContext, type UniformMap, type VertexAttribute,
} from './renderer';
import {
  AIRFRAME_FS, AIRFRAME_VS, ATTRIBUTES, PALETTE_SIZE, POINT_FS, POINT_VS, RING_FS, RING_VS, TRAIL_FS, TRAIL_VS,
} from './shaders';

const FLOAT_BYTES = Float32Array.BYTES_PER_ELEMENT;
const TRAIL_STEPS = 14;
/** Encloses the Earth and everything that flies, so the depth range always covers the fleet. */
const BOUNDS_RADIUS_M = 6_420_000;

const LUMA: Rgb = [0.2126, 0.7152, 0.0722];

/** The altitude colour for a theme. On the pale day globe it is deepened until it stands out. */
export function fleetRgb(altitudeFt: number, palette: AltitudePalette, theme: Theme): Rgb {
  const rgb = altitudeRgb(altitudeFt, palette);
  if (theme === 'night') return rgb;
  const luma = rgb.reduce((sum, channel, i) => sum + channel * LUMA[i], 0);
  const vivid = rgb.map((channel) => Math.max(0, luma + (channel - luma) * 1.9));
  const vividLuma = vivid.reduce((sum, channel, i) => sum + channel * LUMA[i], 0);
  const target = 0.23 + 0.1 * luma;
  return vivid.map((channel) => Math.min(1, (channel * target) / (vividLuma || 1))) as Rgb;
}

const QUAD = new Float32Array([-1, -1, 0, 0, 1, -1, 0, 0, 1, 1, 0, 0, -1, 1, 0, 0]);
const QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);

/** Pairs of points along the trail: x runs 0 to 1 from the aircraft, y is the side. */
function trailStrip(): { vertices: Float32Array; indices: Uint16Array } {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let step = 0; step <= TRAIL_STEPS; step++) {
    vertices.push(step / TRAIL_STEPS, -1, 0, 0, step / TRAIL_STEPS, 1, 0, 0);
    const at = step * 2;
    if (step < TRAIL_STEPS) indices.push(at, at + 1, at + 2, at + 2, at + 1, at + 3);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint16Array(indices) };
}

interface Resources {
  context: GpuContext;
  capacity: number;
  instances: GpuBuffer;
  trails: DrawCommand;
  points: DrawCommand;
  distant: DrawCommand;
  detailed: DrawCommand;
  ring: DrawCommand;
}

/** The fleet's GPU side: one instance buffer and five instanced draws that read it. */
export function createFleetDrawing(view: View) {
  const palette = Array.from({ length: PALETTE_SIZE }, () => new Cartesian3());
  const canvas = new Cartesian2(1, 1);
  const bounds = new BoundingSphere(Cartesian3.ZERO, BOUNDS_RADIUS_M);
  let day = 0;
  let detailedCount = 0;
  let resources: Resources | null = null;

  const uniforms: UniformMap = {
    u_palette: () => palette,
    u_pixelsPerMetre: () => view.pixelsPerMetre,
    u_canvas: () => canvas,
    u_day: () => day,
  };

  const release = () => {
    if (!resources) return;
    for (const command of [resources.trails, resources.points, resources.distant, resources.detailed, resources.ring]) {
      command.vertexArray.destroy();
      command.shaderProgram.destroy();
    }
    resources = null;
  };

  const allocate = (owner: object, context: GpuContext, capacity: number): Resources => {
    const strideInBytes = INSTANCE_FLOATS * FLOAT_BYTES;
    const instances = createVertexBuffer(context, capacity * strideInBytes);
    const shared: VertexAttribute[] = [ATTRIBUTES.i_place, ATTRIBUTES.i_trail, ATTRIBUTES.i_motion, ATTRIBUTES.i_size].map((index, i) => ({
      index, vertexBuffer: instances, componentsPerAttribute: 4, offsetInBytes: i * 4 * FLOAT_BYTES, strideInBytes, instanceDivisor: 1,
    }));
    const flat = (vertices: Float32Array, indices: Uint16Array) => createVertexArray(context, [
      { index: ATTRIBUTES.a_vertex, vertexBuffer: createVertexBuffer(context, vertices), componentsPerAttribute: 4, offsetInBytes: 0, strideInBytes: 4 * FLOAT_BYTES },
      ...shared,
    ], indices);
    const solid = ({ vertices, indices }: Airframe) => {
      const vertexBuffer = createVertexBuffer(context, vertices);
      const stride = FLOATS_PER_VERTEX * FLOAT_BYTES;
      return createVertexArray(context, [
        { index: ATTRIBUTES.a_vertex, vertexBuffer, componentsPerAttribute: 4, offsetInBytes: 0, strideInBytes: stride },
        { index: ATTRIBUTES.a_normal, vertexBuffer, componentsPerAttribute: 3, offsetInBytes: 4 * FLOAT_BYTES, strideInBytes: stride },
        ...shared,
      ], indices);
    };
    const { a_normal: _, ...flatLocations } = ATTRIBUTES;
    const common = { context, owner, boundingVolume: bounds, modelMatrix: Matrix4.IDENTITY };
    const flatCommon = { ...common, uniforms, attributeLocations: flatLocations, solid: false };
    const airframe = (model: Airframe, detailed: number) => createCommand({
      ...common,
      vertexArray: solid(model),
      vertexShader: AIRFRAME_VS,
      fragmentShader: AIRFRAME_FS,
      attributeLocations: ATTRIBUTES,
      uniforms: { ...uniforms, u_detailed: () => detailed, u_detailedCount: () => detailedCount },
      solid: true,
    });
    const strip = trailStrip();
    return {
      context,
      capacity,
      instances,
      trails: createCommand({ ...flatCommon, vertexArray: flat(strip.vertices, strip.indices), vertexShader: TRAIL_VS, fragmentShader: TRAIL_FS }),
      points: createCommand({ ...flatCommon, vertexArray: flat(QUAD, QUAD_INDICES), vertexShader: POINT_VS, fragmentShader: POINT_FS }),
      ring: createCommand({ ...flatCommon, vertexArray: flat(QUAD, QUAD_INDICES), vertexShader: RING_VS, fragmentShader: RING_FS }),
      distant: airframe(buildDistantAirframe(), 0),
      detailed: airframe(buildAirframe(), 1),
    };
  };

  const setColors = (name: AltitudePalette, theme: Theme) => {
    day = theme === 'day' ? 1 : 0;
    palette.forEach((color, i) => {
      const [r, g, b] = fleetRgb((i / (PALETTE_SIZE - 1)) * ALTITUDE_MAX_FT, name, theme);
      Cartesian3.fromElements(r, g, b, color);
    });
  };
  setColors('dusk', 'night');

  return {
    setColors,
    /** Queues this frame's draws; `changed` uploads the layout first. */
    draw(owner: object, frame: FrameState, layout: Layout, changed: boolean, trails: boolean, ring: boolean): void {
      if (!layout.count) return;
      let upload = changed;
      if (!resources || resources.capacity !== layout.capacity || resources.context !== frame.context) {
        release();
        resources = allocate(owner, frame.context, layout.capacity);
        upload = true;
      }
      if (upload) resources.instances.copyFromArrayView(layout.instances.subarray(0, layout.count * INSTANCE_FLOATS));
      canvas.x = view.width;
      canvas.y = view.height;
      detailedCount = layout.detailed;
      const queue = (command: DrawCommand, instances: number) => {
        // Zero would mean "not instanced" to Cesium.
        if (instances <= 0) return;
        command.instanceCount = instances;
        frame.commandList.push(command);
      };
      if (trails) queue(resources.trails, layout.count);
      queue(resources.points, layout.count);
      queue(resources.distant, layout.airframes > layout.detailed ? layout.airframes : 0);
      queue(resources.detailed, layout.detailed);
      if (ring) queue(resources.ring, 1);
    },
    release,
  };
}
