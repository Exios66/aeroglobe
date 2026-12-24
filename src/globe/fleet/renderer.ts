import * as Cesium from 'cesium';
import type { BoundingSphere, Camera, Matrix4, SceneMode } from 'cesium';

/**
 * Cesium's renderer classes are exported at runtime but missing from its types. This file is the
 * only place that touches them; everything else in the fleet layer uses the typed surface below.
 * Any Cesium release may change these classes without notice, so package.json pins the exact version,
 * and an upgrade needs a look at the drawn fleet in a browser.
 */

/** The WebGL context wrapper. Only ever handed back to the renderer. */
export interface GpuContext {
  readonly webgl2: boolean;
}

/** What a primitive receives in `update`. */
export interface FrameState {
  context: GpuContext;
  commandList: DrawCommand[];
  mode: SceneMode;
  passes: { render: boolean };
  camera: Camera;
}

/** Anything `scene.primitives` can hold. */
export interface ScenePrimitive {
  update(frameState: FrameState): void;
  isDestroyed(): boolean;
  destroy(): void;
}

export interface GpuBuffer {
  copyFromArrayView(view: ArrayBufferView, offsetInBytes?: number): void;
}

interface VertexArray {
  destroy(): void;
}

interface ShaderProgram {
  destroy(): void;
}

export interface DrawCommand {
  instanceCount: number;
  vertexArray: VertexArray;
  readonly shaderProgram: ShaderProgram;
}

export type UniformMap = Record<string, () => unknown>;

export interface VertexAttribute {
  index: number;
  vertexBuffer: GpuBuffer;
  componentsPerAttribute: number;
  offsetInBytes: number;
  strideInBytes: number;
  instanceDivisor?: number;
}

interface Internals {
  Buffer: {
    createVertexBuffer(options: { context: GpuContext; typedArray?: ArrayBufferView; sizeInBytes?: number; usage: number }): GpuBuffer;
    createIndexBuffer(options: { context: GpuContext; typedArray: Uint16Array; usage: number; indexDatatype: number }): GpuBuffer;
  };
  BufferUsage: { STATIC_DRAW: number; STREAM_DRAW: number };
  VertexArray: new (options: { context: GpuContext; attributes: VertexAttribute[]; indexBuffer: GpuBuffer }) => VertexArray;
  ShaderSource: new (options: { sources: string[] }) => object;
  ShaderProgram: {
    fromCache(options: {
      context: GpuContext;
      vertexShaderSource: object;
      fragmentShaderSource: object;
      attributeLocations: Record<string, number>;
    }): ShaderProgram;
  };
  RenderState: { fromCache(state: object): object };
  DrawCommand: new (options: Record<string, unknown>) => DrawCommand;
  Pass: { OPAQUE: number };
}

const internals = () => Cesium as unknown as Internals;

/** A vertex buffer: static when given data, otherwise sized for data that changes every frame. */
export function createVertexBuffer(context: GpuContext, source: Float32Array | number): GpuBuffer {
  const { Buffer, BufferUsage } = internals();
  return typeof source === 'number'
    ? Buffer.createVertexBuffer({ context, sizeInBytes: source, usage: BufferUsage.STREAM_DRAW })
    : Buffer.createVertexBuffer({ context, typedArray: source, usage: BufferUsage.STATIC_DRAW });
}

/** Binds attributes and indices together. Destroying the result destroys its buffers too. */
export function createVertexArray(context: GpuContext, attributes: VertexAttribute[], indices: Uint16Array): VertexArray {
  const { Buffer, BufferUsage, VertexArray: Constructor } = internals();
  const indexBuffer = Buffer.createIndexBuffer({
    context,
    typedArray: indices,
    usage: BufferUsage.STATIC_DRAW,
    indexDatatype: Cesium.IndexDatatype.UNSIGNED_SHORT,
  });
  return new Constructor({ context, attributes, indexBuffer });
}

export interface CommandOptions {
  context: GpuContext;
  owner: object;
  vertexArray: VertexArray;
  vertexShader: string;
  fragmentShader: string;
  attributeLocations: Record<string, number>;
  uniforms: UniformMap;
  boundingVolume: BoundingSphere;
  modelMatrix: Matrix4;
  /** Solid shapes write depth and drop their back faces; flat ones do neither. */
  solid: boolean;
}

/**
 * An instanced draw with premultiplied-alpha blending. It runs in the opaque pass, as Cesium's own
 * points do, because the translucent pass rewrites blending for order-independent transparency.
 */
export function createCommand(options: CommandOptions): DrawCommand {
  const { DrawCommand: Constructor, Pass, RenderState, ShaderProgram: Program, ShaderSource } = internals();
  return new Constructor({
    owner: options.owner,
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    vertexArray: options.vertexArray,
    shaderProgram: Program.fromCache({
      context: options.context,
      vertexShaderSource: new ShaderSource({ sources: [options.vertexShader] }),
      fragmentShaderSource: new ShaderSource({ sources: [options.fragmentShader] }),
      attributeLocations: options.attributeLocations,
    }),
    renderState: RenderState.fromCache({
      depthTest: { enabled: true, func: Cesium.WebGLConstants.LEQUAL },
      depthMask: options.solid,
      cull: { enabled: options.solid },
      blending: Cesium.BlendingState.PRE_MULTIPLIED_ALPHA_BLEND,
    }),
    uniformMap: options.uniforms,
    boundingVolume: options.boundingVolume,
    modelMatrix: options.modelMatrix,
    pass: Pass.OPAQUE,
    // The layer culls each aircraft itself, and its bounds enclose the whole Earth.
    cull: false,
    occlude: false,
  });
}
