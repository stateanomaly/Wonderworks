import * as THREE from "./vendor/three.module.js";

const PART_COLORS = {
  // Encoded from the add-on's linear RGBA values for Three's sRGB colors.
  coral: 0xf9a495,
  cream: 0xfcefd3,
  sky: 0xa2d7f6,
  mint: 0xafe6cd,
  lavender: 0xd3c2ec,
  sunny: 0xfedc86,
  charcoal: 0x868e9c,
};

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** A small, local Three.js preview of a canonical Wonderworks concept. */
export class SketchPreview {
  constructor(container, { onSelect } = {}) {
    this.container = container;
    this.onSelect = typeof onSelect === "function" ? onSelect : () => {};
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#3d3d3d");
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000);
    this.camera.up.set(0, 0, 1);
    this.target = new THREE.Vector3(0, 0, 0);
    this.radius = 850;
    this.theta = -0.82;
    this.phi = 1.05;
    this.viewHeight = 600;
    this.conceptGroup = null;
    this.partMeshes = new Map();
    this.selectedPartId = null;
    this.raycaster = new THREE.Raycaster();
    this.pointerNdc = new THREE.Vector2();
    this.disposed = false;
    this.frame = 0;
    this.drag = null;
    this.renderer = null;
    this.canvas = null;
    this.status = null;

    this._buildStage();
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });
      this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.1;
      this.canvas = this.renderer.domElement;
      this.canvas.tabIndex = 0;
      this.canvas.setAttribute("role", "img");
      this.canvas.setAttribute("aria-label", "Wonderworks concept sketch preview");
      this.canvas.style.display = "block";
      this.canvas.style.width = "100%";
      this.canvas.style.height = "100%";
      this.canvas.style.outline = "none";
      this.canvas.style.touchAction = "none";
      container.appendChild(this.canvas);
      this._bindControls();
    } catch (error) {
      this._showStatus("3D preview is unavailable in this browser.");
      this.error = error;
    }

    this.resizeObserver = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => this.resize())
      : null;
    this.resizeObserver?.observe(container);
    this._onWindowResize = () => this.resize();
    globalThis.addEventListener?.("resize", this._onWindowResize);
    this.resize();
  }

  _buildStage() {
    this.scene.add(new THREE.HemisphereLight(0xdce5f1, 0x262a31, 2.0));
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(-350, -450, 700);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xb9d5ff, 0.85);
    fill.position.set(400, 300, 250);
    this.scene.add(fill);

    const grid = new THREE.GridHelper(1000, 40, 0x555555, 0x484848);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -0.5;
    grid.material.transparent = true;
    grid.material.opacity = 0.72;
    this.scene.add(grid);
    this.grid = grid;
    this._addAxis(0xff6262, [-500, 0, 0], [500, 0, 0]);
    this._addAxis(0x74d99a, [0, -500, 0], [0, 500, 0]);
    this._updateCamera();
  }

  _addAxis(color, start, end) {
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(...start), new THREE.Vector3(...end),
    ]);
    const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.82 });
    this.scene.add(new THREE.Line(geometry, material));
  }

  _showStatus(message) {
    if (!this.status) {
      this.status = document.createElement("div");
      this.status.setAttribute("role", "status");
      Object.assign(this.status.style, {
        position: "absolute", inset: "0", display: "grid", placeItems: "center",
        padding: "1rem", color: "#e6e6e6", background: "#3d3d3d",
        font: "500 14px/1.5 system-ui, sans-serif", textAlign: "center",
      });
      if (getComputedStyle(this.container).position === "static") this.container.style.position = "relative";
      this.container.appendChild(this.status);
    }
    this.status.textContent = message;
  }

  _bindControls() {
    this._onPointerDown = (event) => {
      if (event.button !== 0) return;
      this.drag = {
        x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY,
        pointerId: event.pointerId, startedAt: performance.now(), moved: false,
      };
      this.canvas.setPointerCapture?.(event.pointerId);
      this.canvas.focus({ preventScroll: true });
    };
    this._onPointerMove = (event) => {
      if (!this.drag || this.drag.pointerId !== event.pointerId) return;
      const rect = this.canvas.getBoundingClientRect();
      const dx = event.clientX - this.drag.x;
      const dy = event.clientY - this.drag.y;
      const fromStartX = event.clientX - this.drag.startX;
      const fromStartY = event.clientY - this.drag.startY;
      if (fromStartX * fromStartX + fromStartY * fromStartY > 16) this.drag.moved = true;
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
      if (!this.drag.moved) return;
      this.theta -= dx / Math.max(1, rect.width) * Math.PI * 1.8;
      this.phi = clamp(this.phi + dy / Math.max(1, rect.height) * Math.PI, 0.12, Math.PI - 0.12);
      this._updateCamera();
      this._render();
    };
    this._onPointerUp = (event) => {
      if (this.drag?.pointerId !== event.pointerId) return;
      const fromStartX = event.clientX - this.drag.startX;
      const fromStartY = event.clientY - this.drag.startY;
      if (fromStartX * fromStartX + fromStartY * fromStartY > 16) this.drag.moved = true;
      const shouldPick = !this.drag.moved && performance.now() - this.drag.startedAt <= 600;
      this.drag = null;
      if (shouldPick) this._pickPart(event.clientX, event.clientY);
    };
    this._onPointerCancel = (event) => {
      if (this.drag?.pointerId === event.pointerId) this.drag = null;
    };
    this._onWheel = (event) => {
      event.preventDefault();
      this.viewHeight = clamp(this.viewHeight * Math.exp(event.deltaY * 0.001), 12, 10000);
      this._resizeCamera();
      this._render();
    };
    this._onKeyDown = (event) => {
      const step = event.shiftKey ? 0.12 : 0.06;
      if (event.key === "ArrowLeft") this.theta -= step;
      else if (event.key === "ArrowRight") this.theta += step;
      else if (event.key === "ArrowUp") this.phi = clamp(this.phi - step, 0.12, Math.PI - 0.12);
      else if (event.key === "ArrowDown") this.phi = clamp(this.phi + step, 0.12, Math.PI - 0.12);
      else if (event.key === "+" || event.key === "=") this.viewHeight = clamp(this.viewHeight * 0.88, 12, 10000);
      else if (event.key === "-") this.viewHeight = clamp(this.viewHeight / 0.88, 12, 10000);
      else return;
      event.preventDefault();
      this._resizeCamera();
      this._updateCamera();
      this._render();
    };
    this.canvas.addEventListener("pointerdown", this._onPointerDown);
    this.canvas.addEventListener("pointermove", this._onPointerMove);
    this.canvas.addEventListener("pointerup", this._onPointerUp);
    this.canvas.addEventListener("pointercancel", this._onPointerCancel);
    this.canvas.addEventListener("wheel", this._onWheel, { passive: false });
    this.canvas.addEventListener("keydown", this._onKeyDown);
  }

  setConcept(concept) {
    this._clearConcept();
    if (!concept || !Array.isArray(concept.parts)) {
      this.canvas?.setAttribute("aria-label", "Wonderworks concept sketch preview");
      this.fitView();
      this._render();
      return;
    }
    const group = new THREE.Group();
    for (const part of concept.parts.slice(0, 64)) {
      if (!part || !["cube", "sphere", "cylinder", "cone", "loft", "mesh"].includes(part.shape)) continue;
      const dimensions = Array.isArray(part.dimensions) ? part.dimensions.map(Number) : [];
      const position = Array.isArray(part.position) ? part.position.map(Number) : [];
      const rotation = Array.isArray(part.rotation) ? part.rotation.map(Number) : [];
      if (dimensions.length !== 3 || position.length !== 3 || rotation.length !== 3 ||
          [...dimensions, ...position, ...rotation].some((value) => !Number.isFinite(value))) continue;
      const [x, y, z] = dimensions.map((value) => clamp(Math.abs(value), 0.5, 200));
      const geometry = part.shape === "loft"
        ? this._loftGeometry(part.geometry)
        : part.shape === "mesh"
          ? this._meshGeometry(part.geometry)
          : this._geometry(part.shape);
      if (!geometry) continue;
      const color = this._partColor(part.color);
      const material = new THREE.MeshStandardMaterial({
        color, roughness: 0.72, metalness: 0.02, side: THREE.DoubleSide,
        flatShading: part.shape === "mesh" && part.geometry?.smooth === false,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData.customSurface = part.shape === "mesh";
      if (typeof part.id === "string" && part.id) {
        mesh.userData.partId = part.id;
        this.partMeshes.set(part.id, mesh);
      }
      mesh.scale.set(x, y, z);
      mesh.position.set(...position.map((value) => clamp(value, -250, 250)));
      // Three's ZYX Euler order matches Blender's XYZ Euler rotation matrix.
      mesh.rotation.set(...rotation.map((value) => value * Math.PI / 180), "ZYX");
      group.add(mesh);

      if (["cube", "sphere", "cylinder", "cone"].includes(part.shape)) {
        const edgeGeometry = new THREE.EdgesGeometry(geometry, part.shape === "sphere" ? 36 : 24);
        const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x171a1e, transparent: true, opacity: 0.44 });
        mesh.add(new THREE.LineSegments(edgeGeometry, edgeMaterial));
      }
    }
    this.conceptGroup = group;
    this.scene.add(group);
    this.canvas?.setAttribute("aria-label", concept.title
      ? `Wonderworks concept sketch preview: ${concept.title}`
      : "Wonderworks concept sketch preview");
    this.fitView();
    this._render();
  }

  /** Apply selection from an accessible control outside the canvas. */
  setSelection(partId) {
    const nextId = typeof partId === "string" && this.partMeshes.has(partId) ? partId : null;
    if (nextId === this.selectedPartId) return;
    this._clearSelectionStyle();
    this.selectedPartId = nextId;
    const mesh = nextId ? this.partMeshes.get(nextId) : null;
    if (mesh) {
      const outline = mesh.userData.customSurface
        ? new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 35), new THREE.LineBasicMaterial({ color: 0xff984f, toneMapped: false }))
        : new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({
        color: 0xff984f,
        side: THREE.BackSide,
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
        toneMapped: false,
      }));
      outline.scale.setScalar(outline.isLineSegments ? 1.003 : 1.035);
      outline.raycast = () => {};
      mesh.add(outline);
      this.selectionOutline = outline;
    }
    this._render();
  }

  _clearSelectionStyle() {
    if (!this.selectionOutline) return;
    this.selectionOutline.parent?.remove(this.selectionOutline);
    this.selectionOutline.material.dispose();
    if (this.selectionOutline.isLineSegments) this.selectionOutline.geometry.dispose();
    this.selectionOutline = null;
  }

  _pickPart(clientX, clientY) {
    if (!this.canvas || !this.conceptGroup) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    this.pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const intersections = this.raycaster.intersectObjects(this.conceptGroup.children, true);
    let selectedId = null;
    for (const hit of intersections) {
      let object = hit.object;
      while (object && object !== this.conceptGroup) {
        if (typeof object.userData?.partId === "string") {
          selectedId = object.userData.partId;
          break;
        }
        object = object.parent;
      }
      if (selectedId) break;
    }
    this.onSelect(selectedId);
  }

  _geometry(shape) {
    if (shape === "sphere") return new THREE.SphereGeometry(0.5, 24, 16);
    if (shape === "cylinder") {
      const geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 24, 1);
      geometry.rotateX(Math.PI / 2);
      return geometry;
    }
    if (shape === "cone") {
      const geometry = new THREE.ConeGeometry(0.5, 1, 24, 1);
      geometry.rotateX(Math.PI / 2);
      return geometry;
    }
    return new THREE.BoxGeometry(1, 1, 1);
  }

  _partColor(color) {
    if (typeof color === "string" && /^#[\da-f]{6}$/i.test(color)) return new THREE.Color(color);
    return new THREE.Color(PART_COLORS[color] ?? PART_COLORS.coral);
  }

  _loftGeometry(data) {
    const rings = data?.rings;
    const sides = data?.sides;
    if (!Array.isArray(rings) || rings.length < 2 || rings.length > 64 ||
        !Number.isInteger(sides) || sides < 3 || sides > 64) return null;
    let previousZ = -Infinity;
    for (const ring of rings) {
      if (!Array.isArray(ring) || ring.length !== 5 || ring.some((value) => !Number.isFinite(value))) return null;
      if (ring[2] <= previousZ || ring[3] < 0 || ring[4] < 0) return null;
      previousZ = ring[2];
    }

    const positions = [];
    const indices = [];
    for (const [cx, cy, z, rx, ry] of rings) {
      for (let side = 0; side < sides; side += 1) {
        const angle = 2 * Math.PI * side / sides;
        positions.push(cx + rx * Math.cos(angle), cy + ry * Math.sin(angle), z);
      }
    }
    for (let ring = 0; ring < rings.length - 1; ring += 1) {
      const lower = ring * sides;
      const upper = (ring + 1) * sides;
      for (let side = 0; side < sides; side += 1) {
        const next = (side + 1) % sides;
        const a = lower + side;
        const b = lower + next;
        const c = upper + side;
        const d = upper + next;
        // Increasing-angle then increasing-Z gives the outward side winding.
        indices.push(a, b, c, b, d, c);
      }
    }

    // Caps use their own vertices so their normals stay flat at the rim.
    for (const ringIndex of [0, rings.length - 1]) {
      const [cx, cy, z] = rings[ringIndex];
      const base = positions.length / 3;
      positions.push(cx, cy, z);
      for (let side = 0; side < sides; side += 1) {
        const angle = 2 * Math.PI * side / sides;
        positions.push(cx + rings[ringIndex][3] * Math.cos(angle),
          cy + rings[ringIndex][4] * Math.sin(angle), z);
      }
      for (let side = 0; side < sides; side += 1) {
        const current = base + 1 + side;
        const next = base + 1 + (side + 1) % sides;
        if (ringIndex === 0) indices.push(base, next, current);
        else indices.push(base, current, next);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }

  _meshGeometry(data) {
    const vertices = data?.vertices;
    const faces = data?.faces;
    if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > 12000 ||
        !Array.isArray(faces) || !faces.length || faces.length > 24000) return null;
    const positions = [];
    for (const vertex of vertices) {
      if (!Array.isArray(vertex) || vertex.length !== 3 || vertex.some((value) => !Number.isFinite(value))) return null;
      positions.push(...vertex);
    }
    const indices = [];
    for (const face of faces) {
      if (!Array.isArray(face) || face.length !== 3 ||
          face.some((index) => !Number.isInteger(index) || index < 0 || index >= vertices.length)) return null;
      indices.push(...face);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }

  _clearConcept() {
    if (!this.conceptGroup) return;
    this._clearSelectionStyle();
    this.selectedPartId = null;
    this.partMeshes.clear();
    this.scene.remove(this.conceptGroup);
    const geometries = new Set();
    const materials = new Set();
    this.conceptGroup.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);
      if (Array.isArray(object.material)) object.material.forEach((material) => materials.add(material));
      else if (object.material) materials.add(object.material);
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    this.conceptGroup = null;
  }

  fitView() {
    if (!this.conceptGroup) {
      this.target.set(0, 0, 0);
      this.viewHeight = 600;
      this.radius = 850;
      this._resizeCamera();
      this._updateCamera();
      return;
    }
    const bounds = new THREE.Box3().setFromObject(this.conceptGroup);
    if (bounds.isEmpty()) return this.fitViewEmpty();
    bounds.getCenter(this.target);
    const size = bounds.getSize(new THREE.Vector3());
    const extent = Math.max(size.x, size.y, size.z, 24);
    this.viewHeight = clamp(extent * 1.85, 80, 1400);
    this.radius = clamp(extent * 2.8, 180, 4000);
    this._resizeCamera();
    this._updateCamera();
  }

  fitViewEmpty() {
    this.target.set(0, 0, 0);
    this.viewHeight = 600;
    this.radius = 850;
    this._resizeCamera();
    this._updateCamera();
  }

  resetView() {
    this.theta = -0.82;
    this.phi = 1.05;
    this.fitView();
    this._render();
  }

  _resizeCamera() {
    const rect = this.container.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const aspect = rect.width / rect.height;
    this.camera.left = -this.viewHeight * aspect / 2;
    this.camera.right = this.viewHeight * aspect / 2;
    this.camera.top = this.viewHeight / 2;
    this.camera.bottom = -this.viewHeight / 2;
    this.camera.updateProjectionMatrix();
  }

  _updateCamera() {
    const sinPhi = Math.sin(this.phi);
    this.camera.position.set(
      this.target.x + this.radius * sinPhi * Math.cos(this.theta),
      this.target.y + this.radius * sinPhi * Math.sin(this.theta),
      this.target.z + this.radius * Math.cos(this.phi),
    );
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  resize() {
    if (this.disposed || !this.renderer) return;
    const rect = this.container.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    this.renderer.setSize(Math.floor(rect.width), Math.floor(rect.height), false);
    this._resizeCamera();
    this._render();
  }

  _render() {
    if (!this.renderer || this.disposed) return;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.disposed) this.renderer.render(this.scene, this.camera);
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.resizeObserver?.disconnect();
    globalThis.removeEventListener?.("resize", this._onWindowResize);
    if (this.canvas) {
      this.canvas.removeEventListener("pointerdown", this._onPointerDown);
      this.canvas.removeEventListener("pointermove", this._onPointerMove);
      this.canvas.removeEventListener("pointerup", this._onPointerUp);
      this.canvas.removeEventListener("pointercancel", this._onPointerCancel);
      this.canvas.removeEventListener("wheel", this._onWheel);
      this.canvas.removeEventListener("keydown", this._onKeyDown);
    }
    this._clearConcept();
    this.grid?.geometry.dispose();
    if (Array.isArray(this.grid?.material)) this.grid.material.forEach((material) => material.dispose());
    else this.grid?.material.dispose();
    for (const child of this.scene.children) {
      if (child.geometry) child.geometry.dispose();
      if (Array.isArray(child.material)) child.material.forEach((material) => material.dispose());
      else child.material?.dispose();
    }
    this.renderer?.dispose();
    this.canvas?.remove();
    this.status?.remove();
  }
}
