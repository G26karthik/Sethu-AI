import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { colorHexOf, statusOf } from "../lib/colors.js";

// Ported from setu-design.html's Three.js scene. Structure/behavior is
// unchanged (parallax camera, rotating network group, particle transfer
// animation, node labels projected to screen space) — the only real
// difference is that node data now comes from live Firestore props instead
// of a hardcoded array, and colors update reactively as facility.stock_index
// changes rather than via direct mutation from a mocked click handler.

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

const NetworkScene = forwardRef(function NetworkScene({ facilities, edges, onSelectFacility, selectedId }, ref) {
  const mountRef = useRef(null);
  const labelLayerRef = useRef(null);

  const threeRef = useRef({
    renderer: null,
    scene: null,
    camera: null,
    networkGroup: null,
    nodeMeshes: {},
    glowMeshes: {},
    labelEls: {},
    pulseUntil: {},
    activeParticles: [],
    raf: null,
    parallax: { x: 0, y: 0, targetX: 0, targetY: 0 },
    edgesBuilt: false,
    hoverTarget: null,
  });

  useImperativeHandle(ref, () => ({
    launchParticle(fromId, toId, onArrive) {
      const t = threeRef.current;
      const a = t.nodeMeshes[fromId];
      const b = t.nodeMeshes[toId];
      if (!a || !b) {
        if (onArrive) onArrive();
        return;
      }
      const fromVec = a.position.clone();
      const toVec = b.position.clone();
      const mid = fromVec.clone().add(toVec).multiplyScalar(0.5);
      const dist = fromVec.distanceTo(toVec);
      mid.y += 0.9 + dist * 0.12;
      const curve = new THREE.QuadraticBezierCurve3(fromVec, mid, toVec);

      const geom = new THREE.SphereGeometry(0.1, 16, 16);
      const mat = new THREE.MeshBasicMaterial({ color: 0xe8a33d });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.copy(fromVec);
      t.networkGroup.add(mesh);

      const glowGeom = new THREE.SphereGeometry(0.2, 12, 12);
      const glowMat = new THREE.MeshBasicMaterial({ color: 0xe8a33d, transparent: true, opacity: 0.35 });
      const glowMesh = new THREE.Mesh(glowGeom, glowMat);
      glowMesh.position.copy(fromVec);
      t.networkGroup.add(glowMesh);

      t.activeParticles.push({
        mesh,
        glow: glowMesh,
        curve,
        start: performance.now(),
        duration: 1900,
        onArrive: () => {
          t.pulseUntil[toId] = performance.now() + 1100;
          if (onArrive) onArrive();
        },
      });
    },
    pulse(id) {
      threeRef.current.pulseUntil[id] = performance.now() + 900;
    },
  }));

  // one-time scene setup
  useEffect(() => {
    const mount = mountRef.current;
    const t = threeRef.current;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 100);
    camera.position.set(0.6, 4.4, 10.5);
    camera.lookAt(0, -0.3, 0);

    scene.add(new THREE.AmbientLight(0x33406b, 1.4));
    const keyLight = new THREE.PointLight(0xffdca8, 1.1, 40);
    keyLight.position.set(6, 8, 8);
    scene.add(keyLight);
    const rimLight = new THREE.PointLight(0x5a7bd6, 0.5, 40);
    rimLight.position.set(-8, 4, -6);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(20, 20, 0x3a4560, 0x232d44);
    grid.position.y = -1.6;
    grid.material.transparent = true;
    grid.material.opacity = 0.16;
    scene.add(grid);

    const starGeom = new THREE.BufferGeometry();
    const STAR_COUNT = 260;
    const starPositions = new Float32Array(STAR_COUNT * 3);
    for (let s = 0; s < STAR_COUNT; s++) {
      starPositions[s * 3 + 0] = (Math.random() - 0.5) * 40;
      starPositions[s * 3 + 1] = Math.random() * 14 + 1;
      starPositions[s * 3 + 2] = (Math.random() - 0.5) * 40;
    }
    starGeom.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({ color: 0x5a6478, size: 0.045, transparent: true, opacity: 0.4, sizeAttenuation: true });
    scene.add(new THREE.Points(starGeom, starMat));

    const networkGroup = new THREE.Group();
    scene.add(networkGroup);

    t.renderer = renderer;
    t.scene = scene;
    t.camera = camera;
    t.networkGroup = networkGroup;

    const raycaster = new THREE.Raycaster();
    const mouseNDC = new THREE.Vector2(10, 10);

    function updateMouseNDC(evt) {
      const rect = renderer.domElement.getBoundingClientRect();
      mouseNDC.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      mouseNDC.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
    }

    function onPointerMove(evt) {
      updateMouseNDC(evt);
      t.parallax.targetX = mouseNDC.x;
      t.parallax.targetY = mouseNDC.y;
      raycaster.setFromCamera(mouseNDC, camera);
      const hits = raycaster.intersectObjects(Object.values(t.nodeMeshes));
      if (hits.length) {
        renderer.domElement.style.cursor = "pointer";
        t.hoverTarget = hits[0].object.userData.facilityId;
      } else {
        renderer.domElement.style.cursor = "default";
        t.hoverTarget = null;
      }
    }

    function onClick(evt) {
      updateMouseNDC(evt);
      raycaster.setFromCamera(mouseNDC, camera);
      const hits = raycaster.intersectObjects(Object.values(t.nodeMeshes));
      if (hits.length) {
        const id = hits[0].object.userData.facilityId;
        t.pulseUntil[id] = performance.now() + 900;
        onSelectFacility?.(id);
      }
    }

    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("click", onClick);

    function resize() {
      const rect = mount.getBoundingClientRect();
      camera.aspect = rect.width / (rect.height || 1);
      camera.updateProjectionMatrix();
      renderer.setSize(rect.width, rect.height, false);
    }
    window.addEventListener("resize", resize);
    resize();

    const tmpVec = new THREE.Vector3();
    function updateLabels() {
      const rect = mount.getBoundingClientRect();
      for (const [idStr, mesh] of Object.entries(t.nodeMeshes)) {
        mesh.getWorldPosition(tmpVec);
        const projected = tmpVec.clone().project(camera);
        const behind = projected.z > 1;
        const x = (projected.x * 0.5 + 0.5) * rect.width;
        const y = (-(projected.y * 0.5) + 0.5) * rect.height;
        const el = t.labelEls[idStr];
        if (!el) continue;
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
        el.style.opacity = behind ? "0" : "0.85";
      }
    }

    function updateParticles(now) {
      for (let i = t.activeParticles.length - 1; i >= 0; i--) {
        const p = t.activeParticles[i];
        const progress = (now - p.start) / p.duration;
        if (progress >= 1) {
          networkGroup.remove(p.mesh);
          networkGroup.remove(p.glow);
          t.activeParticles.splice(i, 1);
          p.onArrive?.();
          continue;
        }
        const eased = easeInOutCubic(Math.max(0, progress));
        const point = p.curve.getPoint(eased);
        p.mesh.position.copy(point);
        p.glow.position.copy(point);
        p.glow.scale.setScalar(1 + 0.25 * Math.sin(now * 0.02));
      }
    }

    function animate(now) {
      t.raf = requestAnimationFrame(animate);
      networkGroup.rotation.y += 0.0018;

      t.parallax.x += (t.parallax.targetX - t.parallax.x) * 0.03;
      t.parallax.y += (t.parallax.targetY - t.parallax.y) * 0.03;
      camera.position.x = 0.6 + t.parallax.x * 0.9;
      camera.position.y = 4.4 - t.parallax.y * 0.6;
      camera.lookAt(0, -0.3, 0);

      for (const [idStr, mesh] of Object.entries(t.nodeMeshes)) {
        const until = t.pulseUntil[idStr];
        if (until && now < until) {
          mesh.scale.setScalar(1 + 0.35 * Math.abs(Math.sin(now * 0.008)));
        } else {
          mesh.scale.setScalar(1);
        }
      }

      updateParticles(now);
      updateLabels();
      renderer.render(scene, camera);
    }
    t.raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(t.raf);
      window.removeEventListener("resize", resize);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("click", onClick);
      renderer.dispose();
      if (mount.contains(renderer.domElement)) mount.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // sync node meshes + labels whenever the live facility list changes
  useEffect(() => {
    const t = threeRef.current;
    if (!t.networkGroup) return;

    for (const f of facilities) {
      const status = statusOf(f.stock_index);
      const color = colorHexOf(status);
      const idKey = f.id;

      if (!t.nodeMeshes[idKey]) {
        const glowGeom = new THREE.SphereGeometry(0.42, 20, 20);
        const glowMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16 });
        const glow = new THREE.Mesh(glowGeom, glowMat);
        glow.position.set(...f.pos);
        t.networkGroup.add(glow);
        t.glowMeshes[idKey] = glow;

        const geom = new THREE.SphereGeometry(0.22, 26, 26);
        const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.45, roughness: 0.45, metalness: 0.15 });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.set(...f.pos);
        mesh.userData.facilityId = f.id;
        t.networkGroup.add(mesh);
        t.nodeMeshes[idKey] = mesh;

        const el = document.createElement("div");
        el.className = "node-label";
        el.innerHTML = `<span class="nl-dot" style="background:${colorCss(status)}"></span><span class="nl-text">${f.code} \u00b7 ${f.name}</span>`;
        labelLayerRef.current.appendChild(el);
        t.labelEls[idKey] = el;
      } else {
        t.nodeMeshes[idKey].material.color.setHex(color);
        t.nodeMeshes[idKey].material.emissive.setHex(color);
        t.glowMeshes[idKey].material.color.setHex(color);
        const dot = t.labelEls[idKey]?.querySelector(".nl-dot");
        if (dot) dot.style.background = colorCss(status);
      }
    }
  }, [facilities]);

  // build edges once, after node positions exist
  useEffect(() => {
    const t = threeRef.current;
    if (!t.networkGroup || t.edgesBuilt || !edges.length || !facilities.length) return;
    const byId = Object.fromEntries(facilities.map((f) => [f.id, f]));
    for (const [a, b] of edges) {
      if (!byId[a] || !byId[b]) continue;
      const geom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...byId[a].pos),
        new THREE.Vector3(...byId[b].pos),
      ]);
      const mat = new THREE.LineBasicMaterial({ color: 0x3a4560, transparent: true, opacity: 0.38 });
      t.networkGroup.add(new THREE.Line(geom, mat));
    }
    t.edgesBuilt = true;
  }, [edges, facilities]);

  useEffect(() => {
    const t = threeRef.current;
    for (const [idKey, el] of Object.entries(t.labelEls)) {
      el.style.opacity = idKey === selectedId ? "1" : "0.85";
    }
  }, [selectedId]);

  return (
    <>
      <div ref={mountRef} style={{ position: "absolute", inset: 0 }} />
      <div id="label-layer" ref={labelLayerRef}></div>
    </>
  );
});

function colorCss(status) {
  if (status === "critical") return "#C1503A";
  if (status === "low") return "#E8A33D";
  if (status === "healthy") return "#4F9D69";
  return "#5A6478";
}

export default NetworkScene;
