// src/neucore/core/BodyCanvas.js
// Three.js scene setup, camera, renderer, OrbitControls, raycasting
// Phase C: Adds bloom post-processing, premium lighting, ground glow.
import * as THREE from 'three';
import { OrbitControls }    from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer }   from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass }       from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass }  from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass }       from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment }  from 'three/examples/jsm/environments/RoomEnvironment.js';
import { bus } from './JointBus.js';

export class BodyCanvas {
  static _supported;

  static isSupported() {
    if (BodyCanvas._supported !== undefined) return BodyCanvas._supported;
    const canvas = document.createElement('canvas');
    try {
      // This Three.js version requires WebGL 2; WebGL 1 cannot render the scene.
      const context = canvas.getContext('webgl2');
      BodyCanvas._supported = !!context;
      context?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Browsers can reject context creation instead of returning null.
      BodyCanvas._supported = false;
    }
    return BodyCanvas._supported;
  }

  // opts.environment: 'studio' = light clinical room (transparent canvas over a
  // CSS backdrop, no bloom, soft contact shadow). Omitted = the original dark scene.
  constructor(container, opts = {}) {
    this.container = container;
    this._studio   = opts.environment === 'studio';
    this._lowPower = window.matchMedia('(max-width: 900px), (pointer: coarse)').matches;
    this._skeleton  = null;
    this._fxLayer   = null;
    this._hoveredKey = null;
    this._activeKey  = null;
    this._raycaster  = new THREE.Raycaster();
    this._mouse      = new THREE.Vector2();
    this._clock      = new THREE.Clock();
    this._lastFrameTime = 0;
    this._frameCallbacks = new Set();
    this._lastInputAt = 0;      // ms; studio draws at full rate only shortly after input or while the camera is moving
    // Studio only: people who ask for less motion get no slow turn and no float.
    this._reduceMotion = this._studio && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this._lastDrawAt  = 0;
    this._lastDragAt  = 0;      // ms; only drag, wheel and camera tweens lower the pixel ratio (hover does not)

    this._initRenderer();
    this._initScene();
    this._initCamera();
    this._initControls();
    this._initLights();
    this._initGroundGlow();
    this._initPostProcessing();
    this._bindEvents();
    this._animate();
  }

  _initRenderer() {
    // Defensive: if a previous BodyCanvas left a canvas behind (e.g. the user
    // clicked Generate again while a prior instance was still mid-load), strip
    // every existing canvas so we don't end up with two overlapping renders.
    if (this.container) {
      Array.from(this.container.querySelectorAll('canvas')).forEach(c => c.remove());
    }

    this.renderer = new THREE.WebGLRenderer({
      antialias: this._studio || !this._lowPower,   // studio is one small card: smooth edges are worth the cost, even on phones
      alpha: this._studio,
    });
    if (this._studio) this.renderer.setClearColor(0x000000, 0);
    // Studio is a small card: 2x pixels cost ~78% more fill for no visible gain over 1.5x.
    // Studio draws sharper when still (cheap: ~30 fps) and lighter while you drag or zoom; see _fitPixelRatio.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this._lowPower && !this._studio ? 1.5 : 2));
    this.renderer.setSize(this.container.clientWidth || 800, this.container.clientHeight || 600);
    this.renderer.localClippingEnabled = true;   // écorché skin half-clip
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.domElement.style.position = 'relative';
    this.renderer.domElement.style.zIndex   = '1';
    this.container.appendChild(this.renderer.domElement);
  }

  _initScene() {
    this.scene = new THREE.Scene();
    if (this._studio) return;   // backdrop is CSS; fog would tint bones toward black
    this.scene.background = new THREE.Color(0x040A14);
    // Exponential fog gives a softer, more cinematic depth falloff than linear
    this.scene.fog = new THREE.FogExp2(0x07111A, 0.085);
  }

  _initCamera() {
    const w = this.container.clientWidth  || 800;
    const h = this.container.clientHeight || 600;
    // Tighter FOV reads as more cinematic / less "demo"
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 50);
    // Studio frames the figure larger in its card (about 88% of the height instead of 77%).
    if (this._studio) this.camera.position.set(0.3, 0.95, 2.9);
    else this.camera.position.set(0.4, 1.0, 3.4);
  }

  _initControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan    = false;
    this.controls.enableZoom   = true;
    this.controls.minDistance  = 1.0;
    this.controls.maxDistance  = 8.0;
    this.controls.minPolarAngle = Math.PI * 0.1;
    this.controls.maxPolarAngle = Math.PI * 0.9;
    this.controls.autoRotate    = !this._reduceMotion;
    this.controls.autoRotateSpeed = 0.4;
    this.controls.target.set(0, this._studio ? 0.9 : 0.85, 0);
    this.controls.update();
  }

  _initLights() {
    if (this._studio) {
      this.scene.add(new THREE.AmbientLight(0xFFFFFF, 1.2));
      const key = new THREE.DirectionalLight(0xFFFFFF, 0.9);
      key.position.set(-2.5, 4, 3);
      this.scene.add(key);
      return;
    }
    // Cool ambient base
    this.scene.add(new THREE.AmbientLight(0x0E1A28, 1.8));

    // Key — teal/cyan from front-top-left
    const key = new THREE.DirectionalLight(0x67E8F9, 0.85);
    key.position.set(-2.5, 4, 3);
    this.scene.add(key);

    // Rim — cooler cyan from behind, picks out silhouette
    const rim = new THREE.DirectionalLight(0x14B8A6, 0.55);
    rim.position.set(2, 2.5, -3.5);
    this.scene.add(rim);

    // Warm bounce — gold under-light for premium contrast
    const bounce = new THREE.DirectionalLight(0xD4AF37, 0.18);
    bounce.position.set(0, -2, 2);
    this.scene.add(bounce);

    // Subtle hemisphere — sky/ground tint
    const hemi = new THREE.HemisphereLight(0x67E8F9, 0x040A14, 0.35);
    this.scene.add(hemi);
  }

  _initGroundGlow() {
    // Soft circular emissive disc beneath the figure — anchors the scene + adds depth
    // Studio uses a small contact-shadow disc; the dark scene keeps the wide glow pool.
    const geo = new THREE.CircleGeometry(this._studio ? 0.9 : 2.2, 64);
    const mat = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float time;
        varying vec2 vUv;
        void main() {
          vec2 c = vUv - 0.5;
          float d = length(c) * 2.0;
          float ring  = smoothstep(1.0, 0.0, d);
          float pulse = 0.85 + 0.15 * sin(time * 0.8);
          vec3 teal   = vec3(0.078, 0.722, 0.651);
          vec3 cyan   = vec3(0.404, 0.910, 0.976);
          vec3 col    = mix(teal, cyan, ring) * ring * pulse;
          gl_FragColor = vec4(col, ring * 0.55);
        }
      `,
    });
    if (this._studio) {
      // A tight contact shadow under the feet with a soft penumbra, like a figure standing in a lit
      // room. The old pool was 4.4 m across and read as a grey smear.
      mat.fragmentShader = `
        uniform float time;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float core = exp(-d * d * 10.0) * 0.20;
          float soft = exp(-d * d * 2.6) * 0.10;
          gl_FragColor = vec4(vec3(0.05, 0.09, 0.08), core + soft);
        }
      `;
    }
    this._groundGlow = new THREE.Mesh(geo, mat);
    this._groundGlow.rotation.x = -Math.PI / 2;
    this._groundGlow.position.y = -0.02;
    this.scene.add(this._groundGlow);
  }

  _initPostProcessing() {
    if (this._lowPower || this._studio) return;
    const w = this.container.clientWidth  || 800;
    const h = this.container.clientHeight || 600;
    this.composer = new EffectComposer(this.renderer);
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    this.composer.addPass(new RenderPass(this.scene, this.camera));

    // UnrealBloom: (resolution, strength, radius, threshold)
    // Restrained settings — a crisp rim glow, not a hazy bright wash.
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(w, h),
      0.32,   // strength — subtle glow only
      0.28,   // radius   — tight, not blurry
      0.62    // threshold — only the very brightest pixels bloom
    );
    this.composer.addPass(this.bloom);

    this.composer.addPass(new OutputPass());
  }

  _bindEvents() {
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this._contextLost = true;
      cancelAnimationFrame(this._rafId);
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      if (!this._contextLost) return;
      this._contextLost = false;
      this._animate();
    });
    this.renderer.domElement.addEventListener('wheel', () => this.wake(), { passive: true });
    this.renderer.domElement.addEventListener('pointerdown', (e) => {
      this.wake();
      this._downAt = { x: e.clientX, y: e.clientY };
    });
    this.renderer.domElement.addEventListener('pointermove', (e) => {
      this._lastInputAt = performance.now();                // hover keeps full rate
      if (e.buttons) this._lastDragAt = this._lastInputAt;  // a drag also lowers the pixel ratio
      this._onMove(e);
    });
    // Closing the panel (X, Save, Esc) must end the selection here too, or the bones stay dimmed,
    // auto-rotate stays off and the studio loop never goes idle.
    this._onBusDeselect = (e) => {
      const key = e.detail && e.detail.jointKey;
      if (!this._activeKey || (key && key !== this._activeKey)) return;
      this._activeKey = null;
      this._skeleton?.resetAllOpacity();
      if (!this.holdAutoRotate) this.controls.autoRotate = !this._reduceMotion;
    };
    bus.addEventListener('joint:deselect', this._onBusDeselect);
    this.renderer.domElement.addEventListener('click', (e) => {
      const d = this._downAt;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
      this._onClick(e);
    });
    this._resizeListener = () => this._onResize();
    window.addEventListener('resize', this._resizeListener);
  }

  _onResize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    // The viewport has no box while its panel is folded shut (js/panelFold.js),
    // and resizing to zero leaves the camera with a NaN aspect. The fold re-
    // fires resize when it reopens, so skipping here loses nothing.
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) this.composer.setSize(w, h);
    if (this.bloom)    this.bloom.setSize(w, h);
  }

  addFrameCallback(callback) {
    if (typeof callback !== 'function') return () => {};
    this._frameCallbacks.add(callback);
    return () => this._frameCallbacks.delete(callback);
  }

  _getJointMeshes() {
    return this._skeleton ? [...this._skeleton.jointMeshes.values()] : [];
  }

  _raycast(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this._mouse.x = ((e.clientX - rect.left) / rect.width)  * 2 - 1;
    this._mouse.y = -((e.clientY - rect.top)  / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._mouse, this.camera);
    return this._raycaster.intersectObjects(this._getJointMeshes(), false);
  }

  _onMove(e) {
    if (!this._skeleton) return;
    const hits = this._raycast(e);
    const key  = hits.length ? (hits[0].object.userData.jointKey ?? hits[0].object.name) : null;

    if (key !== this._hoveredKey) {
      if (this._hoveredKey) bus.emit('joint:hoverout', { jointKey: this._hoveredKey });
      this._hoveredKey = key;
      if (key) {
        this._skeleton.highlightJoint(key, 0.6);
        bus.emit('joint:hover', { jointKey: key });
        this.renderer.domElement.style.cursor = 'pointer';
        this.controls.autoRotate = false;
      } else {
        this.renderer.domElement.style.cursor = '';
        // holdAutoRotate: an external owner (ZoneDirector zone focus / reduced
        // motion) is keeping the camera still — don't restart the idle spin.
        if (!this._activeKey && !this.holdAutoRotate) this.controls.autoRotate = !this._reduceMotion;
      }
    }
  }

  _onClick(e) {
    if (!this._skeleton) return;
    const hits = this._raycast(e);
    if (!hits.length) {
      // Deselect
      if (this._activeKey) {
        bus.emit('joint:deselect', { jointKey: this._activeKey });
        this._skeleton.resetAllOpacity();
        this._activeKey = null;
        if (!this.holdAutoRotate) this.controls.autoRotate = !this._reduceMotion;
      }
      return;
    }
    this.selectJoint(hits[0].object.userData.jointKey ?? hits[0].object.name);
  }

  // Select a joint exactly as a click on it does: dim the rest, fly the camera to it, open its panel.
  // Public so a keyboard path (JointPicker) reaches the same panel as the mouse.
  selectJoint(key) {
    if (!this._skeleton || !key || key === this._activeKey) return;
    if (!this._skeleton.jointMeshes.has(key)) return;
    this._activeKey = key;
    this._skeleton.dimAllExcept(key);
    this.controls.autoRotate = false;
    // Zoom camera toward joint
    const worldPos = this._skeleton.getJointWorldPos(key);
    this._zoomToJoint(worldPos);
    bus.emit('joint:select', { jointKey: key, worldPos });
  }

  animateCameraTo(targetVec, camPosVec, duration = 1200) {
    const from       = this.camera.position.clone();
    const fromTarget = this.controls.target.clone();
    const ease       = t => t < 0.5 ? 2*t*t : -1+(4-2*t)*t;
    const t0         = performance.now();
    const tick = (now) => {
      const raw = Math.min((now - t0) / duration, 1);
      const t   = ease(raw);
      this.camera.position.lerpVectors(from, camPosVec, t);
      this.controls.target.lerpVectors(fromTarget, targetVec, t);
      this.controls.update();
      this.wake();
      if (raw < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  _zoomToJoint(worldPos) {
    const target = worldPos.clone();
    const camTo  = target.clone().add(new THREE.Vector3(0.3, 0.2, 0.8));
    const start  = { t: 0 };
    const from   = { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z };
    const to     = { x: camTo.x, y: camTo.y, z: camTo.z };
    const fromTarget = this.controls.target.clone();

    const ease = (t) => t < 0.5 ? 2*t*t : -1+(4-2*t)*t;
    const dur  = 800;
    const t0   = performance.now();

    const tick = (now) => {
      const raw = Math.min((now - t0) / dur, 1);
      const t   = ease(raw);
      this.camera.position.set(
        from.x + (to.x - from.x) * t,
        from.y + (to.y - from.y) * t,
        from.z + (to.z - from.z) * t,
      );
      this.controls.target.lerpVectors(fromTarget, target, t);
      this.controls.update();
      this.wake();
      if (raw < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // Tell the studio loop something is moving the camera, so it draws at full rate.
  wake() { this._lastInputAt = this._lastDragAt = performance.now(); }

  // Stop drawing while the canvas is off screen (the landing page hologram).
  // resume() is a no-op unless pause() ran, so existing callers are unaffected.
  pause() {
    if (this._paused) return;
    this._paused = true;
    cancelAnimationFrame(this._rafId);
  }

  resume() {
    if (!this._paused || this._disposed || this._contextLost) return;
    this._paused = false;
    this._animate();
  }

  _animate() {
    if (this._disposed || this._contextLost || this._paused) return;
    this._rafId = requestAnimationFrame(() => this._animate());
    const t = this._clock.getElapsedTime();
    const dt = Math.min(Math.max(t - this._lastFrameTime, 0), 0.05);
    this._lastFrameTime = t;
    this._frameCallbacks.forEach((callback) => callback(dt, t));
    this.controls.update();
    if (this._skeleton)  this._skeleton.update(t);
    if (this._fxLayer)   this._fxLayer.update();
    if (this._groundGlow) this._groundGlow.material.uniforms.time.value = t;
    if (this._studio) {
      const resized = this._fitPixelRatio(performance.now() - this._lastDragAt < 1500);
      // The slow turn and float read smoothly at ~30 fps. A frame that just resized the buffer is always drawn,
      // because resizing clears the canvas and skipping it would show one blank frame.
      if (!resized && this._isIdle() && performance.now() - this._lastDrawAt < 33) return;
      this._skeleton?.fitHotspotsToView(this.camera);
    }
    this._lastDrawAt = performance.now();
    if (this.composer)   this.composer.render();
    else                 this.renderer.render(this.scene, this.camera);
  }

  // Full pixel density when still, 1.5x while the coach is dragging, zooming or the camera is flying.
  // Returns true when the drawing buffer was reallocated (it is blank until the next draw).
  _fitPixelRatio(heavy) {
    const want = Math.min(window.devicePixelRatio, heavy ? 1.5 : 2);
    if (Math.abs(this.renderer.getPixelRatio() - want) < 0.01) return false;
    if (!this.container.clientWidth || !this.container.clientHeight) return false;   // folded shut: nothing to resize
    this.renderer.setPixelRatio(want);   // also resizes the buffer to the current size
    return true;
  }

  // Studio: light the bones with a soft room environment and a physical material, so they read
  // as bone (soft sheen, believable shadows) instead of flat paint. Returns false if unsupported.
  applyStudioPhysicalLook(skeleton, baseColor, deepColor) {
    if (!this._studio || !skeleton || !skeleton._gltfRoot) return false;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    // The environment now carries most of the light; keep a gentle key for form.
    this.scene.traverse((o) => {
      if (o.isAmbientLight) o.intensity = 0.0;
      else if (o.isDirectionalLight) o.intensity = 1.35;
    });
    skeleton.usePhysicalBone(new THREE.MeshPhysicalMaterial({
      roughness: 0.66, metalness: 0, clearcoat: 0.10, clearcoatRoughness: 0.45,
      envMapIntensity: 0.14, side: THREE.DoubleSide,
    }), baseColor, deepColor);
    return true;
  }

  // Idle = nobody is rotating, hovering or selecting, and no simulator is driving frames.
  _isIdle() {
    return !this._activeKey && !this._hoveredKey && this._frameCallbacks.size === 0
      && performance.now() - this._lastInputAt > 1500;
  }

  destroy() {
    this._disposed = true;
    window.removeEventListener('resize', this._resizeListener);
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._frameCallbacks.clear();
    if (this._fxLayer && typeof this._fxLayer.destroy === 'function') {
      try { this._fxLayer.destroy(); } catch {}
    }
    if (this._skeleton && typeof this._skeleton.destroy === 'function') {
      try { this._skeleton.destroy(); } catch {}
    }
    try { this.scene?.environment?.dispose(); } catch {}      // studio room lighting (GPU texture)
    bus.removeEventListener('joint:deselect', this._onBusDeselect);
    try { this.controls?.dispose(); } catch {}
    try { this.composer?.dispose?.(); } catch {}
    try { this.renderer?.dispose(); } catch {}
    try { this.renderer?.forceContextLoss?.(); } catch {}
    if (this.renderer?.domElement && this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
