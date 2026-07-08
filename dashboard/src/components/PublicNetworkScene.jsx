import { useEffect, useRef } from "react";
import * as THREE from "three";
import { colorHexOf } from "../lib/colors.js";

// Landing-page hero visual for anonymous visitors — a decorative cousin of
// NetworkScene.jsx, not a rendering of live data. NetworkScene needs real
// facility docs (Firestore reads gated behind isSignedIn() in
// firestore.rules), which an anonymous visitor can't fetch — so this scene
// uses a small, fixed, illustrative node set instead, built once with the
// exact same lighting/material technique so the landing page and the real
// dashboard feel like one continuous visual language, not two different
// products. No pointer interactivity here (no facility to click through to)
// — just ambient rotation and a recurring, unprompted particle transfer to
// keep the "a living network, always moving" idea visible before anyone
// signs in.

const ILLUSTRATIVE_NODES = [
  { id: "a", pos: [-3.4, 0.6, 0.4], status: "critical" },
  { id: "b", pos: [-1.6, -0.4, 2.1], status: "low" },
  { id: "c", pos: [0.2, 1.1, -1.3], status: "healthy" },
  { id: "d", pos: [1.9, -0.7, 1.4], status: "low" },
  { id: "e", pos: [3.3, 0.3, -0.6], status: "healthy" },
  { id: "f", pos: [-0.6, -1.4, -2.0], status: "healthy" },
  { id: "g", pos: [2.6, 1.6, 2.0], status: "critical" },
];

const ILLUSTRATIVE_EDGES = [
  ["a", "b"], ["b", "c"], ["c", "d"], ["d", "e"],
  ["b", "f"], ["c", "g"], ["d", "g"],
];

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export default function PublicNetworkScene() {
  const mountRef = useRef(null);

  useEffect(() => {
    const mount = mountRef.current;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 100);
    camera.position.set(0.4, 2.6, 9.5);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.AmbientLight(0x33406b, 1.4));
    const keyLight = new THREE.PointLight(0xffdca8, 1.1, 40);
    keyLight.position.set(6, 8, 8);
    scene.add(keyLight);
    const rimLight = new THREE.PointLight(0x5a7bd6, 0.5, 40);
    rimLight.position.set(-8, 4, -6);
    scene.add(rimLight);

    const starGeom = new THREE.BufferGeometry();
    const STAR_COUNT = 220;
    const starPositions = new Float32Array(STAR_COUNT * 3);
    for (let s = 0; s < STAR_COUNT; s++) {
      starPositions[s * 3 + 0] = (Math.random() - 0.5) * 36;
      starPositions[s * 3 + 1] = Math.random() * 12 - 2;
      starPositions[s * 3 + 2] = (Math.random() - 0.5) * 36;
    }
    starGeom.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({ color: 0x5a6478, size: 0.045, transparent: true, opacity: 0.4, sizeAttenuation: true });
    scene.add(new THREE.Points(starGeom, starMat));

    const networkGroup = new THREE.Group();
    scene.add(networkGroup);

    const nodeMeshes = {};
    const byId = Object.fromEntries(ILLUSTRATIVE_NODES.map((n) => [n.id, n]));

    for (const n of ILLUSTRATIVE_NODES) {
      const color = colorHexOf(n.status);
      const glowGeom = new THREE.SphereGeometry(0.34, 20, 20);
      const glowMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18 });
      const glow = new THREE.Mesh(glowGeom, glowMat);
      glow.position.set(...n.pos);
      networkGroup.add(glow);

      const geom = new THREE.SphereGeometry(0.18, 26, 26);
      const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.45, roughness: 0.45, metalness: 0.15 });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(...n.pos);
      networkGroup.add(mesh);
      nodeMeshes[n.id] = mesh;
    }

    for (const [a, b] of ILLUSTRATIVE_EDGES) {
      const geom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...byId[a].pos),
        new THREE.Vector3(...byId[b].pos),
      ]);
      const mat = new THREE.LineBasicMaterial({ color: 0x3a4560, transparent: true, opacity: 0.42 });
      networkGroup.add(new THREE.Line(geom, mat));
    }

    const activeParticles = [];
    function launchParticle(fromId, toId) {
      const a = nodeMeshes[fromId];
      const b = nodeMeshes[toId];
      if (!a || !b) return;
      const fromVec = a.position.clone();
      const toVec = b.position.clone();
      const mid = fromVec.clone().add(toVec).multiplyScalar(0.5);
      mid.y += 0.9;
      const curve = new THREE.QuadraticBezierCurve3(fromVec, mid, toVec);

      const geom = new THREE.SphereGeometry(0.09, 16, 16);
      const mat = new THREE.MeshBasicMaterial({ color: 0xe8a33d });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.copy(fromVec);
      networkGroup.add(mesh);

      activeParticles.push({ mesh, curve, start: performance.now(), duration: 1900 });
    }

    let nextLaunchAt = performance.now() + 900;
    function maybeLaunch(now) {
      if (now < nextLaunchAt) return;
      const [a, b] = ILLUSTRATIVE_EDGES[Math.floor(Math.random() * ILLUSTRATIVE_EDGES.length)];
      launchParticle(a, b);
      nextLaunchAt = now + 2400 + Math.random() * 1400;
    }

    function resize() {
      const rect = mount.getBoundingClientRect();
      camera.aspect = rect.width / (rect.height || 1);
      camera.updateProjectionMatrix();
      renderer.setSize(rect.width, rect.height, false);
    }
    window.addEventListener("resize", resize);
    resize();

    let raf = null;
    function animate(now) {
      raf = requestAnimationFrame(animate);
      networkGroup.rotation.y += 0.0012;
      camera.position.x = 0.4 + Math.sin(now * 0.00016) * 0.5;
      camera.position.y = 2.6 + Math.sin(now * 0.00011) * 0.2;
      camera.lookAt(0, 0, 0);

      maybeLaunch(now);
      for (let i = activeParticles.length - 1; i >= 0; i--) {
        const p = activeParticles[i];
        const progress = (now - p.start) / p.duration;
        if (progress >= 1) {
          networkGroup.remove(p.mesh);
          activeParticles.splice(i, 1);
          continue;
        }
        const point = p.curve.getPoint(easeInOutCubic(Math.max(0, progress)));
        p.mesh.position.copy(point);
      }

      renderer.render(scene, camera);
    }
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      renderer.dispose();
      if (mount.contains(renderer.domElement)) mount.removeChild(renderer.domElement);
    };
  }, []);

  return <div ref={mountRef} style={{ position: "absolute", inset: 0 }} aria-hidden="true" />;
}
