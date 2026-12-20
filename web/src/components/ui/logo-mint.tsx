"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export type LogoMintProps = {
  logoUrl?: string;
  logoSvg?: string;
  color?: string;
  background?: string;
  speed?: number;
  interactive?: boolean;
  className?: string;
  label?: string;
};

const TAU = Math.PI * 2;

/**
 * VeilCash geometric V + diamond keystone emblem (filled vector paths only for clean 3D SVGLoader extrusion).
 */
export const VEILCASH_COIN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="black">' +
  '<path d="M18 28H40L72.5 93L64 108L18 28Z"/>' +
  '<path d="M110 28H88L55.5 93L64 108L110 28Z"/>' +
  '<path d="M64 24L77 41L64 58L51 41L64 24Z"/>' +
  "</svg>";

function studioMap(renderer: THREE.WebGLRenderer, cool: boolean) {
  const w = 768;
  const h = 384;
  const data = new Float32Array(w * h * 4);
  const panels = [
    { x: 0.22, y: 0.43, sx: 0.072, sy: 0.29, p: 5.8 },
    { x: 0.49, y: 0.42, sx: 0.023, sy: 0.25, p: 7 },
    { x: 0.72, y: 0.35, sx: 0.018, sy: 0.18, p: 2.4 },
    { x: 0.89, y: 0.64, sx: 0.06, sy: 0.12, p: 0.7 },
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let f = 0.016 + 0.045 * Math.max(0, 1 - Math.abs(y / h - 0.5) * 2);
      for (const a of panels) {
        let dx = Math.abs(x / w - a.x);
        dx = Math.min(dx, 1 - dx);
        const dy = y / h - a.y;
        f += a.p * Math.exp(-Math.pow(dx / a.sx, 2) - Math.pow(dy / a.sy, 2));
      }
      const i = (y * w + x) * 4;
      data[i] = f;
      data[i + 1] = f * (cool ? 1 : 0.94);
      data[i + 2] = f * (cool ? 1.0 : 0.82);
      data[i + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(tex);
  tex.dispose();
  pmrem.dispose();
  return env;
}

function surfaceTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const ctx = c.getContext("2d")!;
  const im = ctx.createImageData(512, 512);
  let seed = 381;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const i = (y * 512 + x) * 4;
      const v = 126 + random() * 100;
      im.data[i] = im.data[i + 1] = im.data[i + 2] = v;
      im.data[i + 3] = 255;
    }
  }
  ctx.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 1);
  t.anisotropy = 8;
  return t;
}

function glowTexture(star = false) {
  const n = 512;
  const data = new Float32Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = ((x + 0.5) / n) * 2 - 1;
      const v = ((y + 0.5) / n) * 2 - 1;
      const r2 = u * u + v * v;
      const soft =
        Math.max(0, Math.exp(-r2 * 7) - Math.exp(-7)) * 0.58 + Math.exp(-r2 * 90) * 0.42;
      const cross = star ? Math.exp(-Math.pow((u + 0.22 * v) * 55, 2) - v * v * 5) * 0.24 : 0;
      const i = (y * n + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 1;
      data[i + 3] = Math.min(1, soft + cross) * (1 - THREE.MathUtils.smoothstep(r2, 0.72, 1));
    }
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export function LogoMint({
  logoUrl,
  logoSvg,
  color = "#e6c277",
  background = "#050403",
  speed = 0.65,
  interactive = true,
  className = "",
  label = "Animated metallic VeilCash logo coin",
}: LogoMintProps) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const pose = useRef({ yaw: -0.52, pitch: -0.18 });
  const controls = useRef({ speed, interactive });

  useEffect(() => {
    controls.current = { speed, interactive };
  }, [speed, interactive]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      const timer = window.setTimeout(() => setFailed(true), 0);
      return () => window.clearTimeout(timer);
    }

    renderer.setPixelRatio(1);
    renderer.setClearColor(0, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.8;
    el.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = "width:100%;height:100%;display:block";

    const cool = color === "#d5dde5" || color === "#3c4656";
    const titanium = color === "#3c4656";
    const tint = new THREE.Color(cool ? "#f6f5f0" : "#fff0c4");
    const scene = new THREE.Scene();
    const env = studioMap(renderer, cool);
    scene.environment = env.texture;

    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    camera.position.set(0, 0, 6.6);

    const rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: Math.min(4, renderer.capabilities.maxSamples),
    });
    const composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.28, 0.52, 1.12);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    const coin = new THREE.Group();
    scene.add(coin);
    const grain = surfaceTexture();

    const gold = new THREE.MeshPhysicalMaterial({
      color,
      metalness: 1,
      roughness: titanium ? 0.43 : 0.245,
      envMapIntensity: titanium ? 0.68 : 0.88,
      clearcoat: 0.22,
      clearcoatRoughness: 0.2,
      bumpMap: grain,
      bumpScale: 0.0012,
    });
    const edge = new THREE.MeshPhysicalMaterial({
      color,
      metalness: 1,
      roughness: titanium ? 0.4 : 0.26,
      envMapIntensity: 1.3,
      clearcoat: 0.14,
      clearcoatRoughness: 0.35,
    });
    const stamp = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(color).lerp(
        new THREE.Color(cool ? "#ececec" : "#fff0c9"),
        titanium ? 0.1 : 0.28,
      ),
      metalness: 1,
      roughness: titanium ? 0.48 : 0.38,
      envMapIntensity: titanium ? 0.95 : 1.28,
      bumpMap: grain,
      bumpScale: 0.0032,
      roughnessMap: grain,
      clearcoat: 0.13,
      clearcoatRoughness: 0.29,
    });
    const stampEdge = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(color).lerp(new THREE.Color(cool ? "#ffffff" : "#fff1c8"), 0.25),
      metalness: 1,
      roughness: titanium ? 0.36 : 0.21,
      envMapIntensity: titanium ? 1.15 : 1.65,
      clearcoat: 0.12,
      clearcoatRoughness: 0.26,
    });
    const shadow = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).multiplyScalar(0.46),
      metalness: 1,
      roughness: 0.3,
    });

    const profile = [
      [0, -0.106],
      [1.365, -0.106],
      [1.425, -0.103],
      [1.465, -0.086],
      [1.485, -0.052],
      [1.485, 0.052],
      [1.465, 0.086],
      [1.425, 0.103],
      [1.365, 0.106],
      [0, 0.106],
    ].map(([x, y]) => new THREE.Vector2(x, y));

    const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 256), gold);
    body.rotation.x = Math.PI / 2;
    coin.add(body);

    for (const side of [-1, 1]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(1.429, 0.013, 16, 256), edge);
      rim.position.z = side * 0.106;
      coin.add(rim);
      const line = new THREE.Mesh(new THREE.TorusGeometry(1.395, 0.004, 10, 256), shadow);
      line.position.z = side * 0.108;
      coin.add(line);
    }

    const reedShape = new THREE.Shape();
    reedShape.moveTo(-0.009, -0.008);
    reedShape.lineTo(0.005, -0.008);
    reedShape.quadraticCurveTo(0.009, -0.008, 0.009, -0.004);
    reedShape.lineTo(0.009, 0.004);
    reedShape.quadraticCurveTo(0.009, 0.008, 0.005, 0.008);
    reedShape.lineTo(-0.009, 0.008);
    reedShape.closePath();

    const reedGeometry = new THREE.ExtrudeGeometry(reedShape, {
      depth: 0.116,
      bevelEnabled: true,
      bevelSegments: 2,
      bevelSize: 0.0018,
      bevelThickness: 0.004,
      curveSegments: 3,
    });
    reedGeometry.translate(0, 0, -0.058);

    const ridges = new THREE.InstancedMesh(reedGeometry, edge, 216);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 216; i++) {
      const a = (i / 216) * TAU;
      dummy.position.set(Math.cos(a) * 1.482, Math.sin(a) * 1.482, 0);
      dummy.rotation.z = a;
      dummy.updateMatrix();
      ridges.setMatrixAt(i, dummy.matrix);
    }
    coin.add(ridges);

    const logo = new THREE.Group();
    coin.add(logo);
    let disposed = false;

    const buildLogo = (svg: string) => {
      if (disposed) return;
      const parsed = new SVGLoader().parse(svg);
      const shapes: THREE.Shape[] = [];
      for (const p of parsed.paths) {
        const st = p.userData?.style as { fill?: string; fillOpacity?: number } | undefined;
        if (st?.fill === "none" || st?.fillOpacity === 0) continue;
        shapes.push(...SVGLoader.createShapes(p));
      }
      if (!shapes.length) throw Error("SVG needs filled shapes");
      const box = new THREE.Box2();
      for (const shape of shapes) {
        for (const pt of shape.getPoints(20)) box.expandByPoint(pt);
      }
      const size = box.getSize(new THREE.Vector2());
      const center = box.getCenter(new THREE.Vector2());
      const k = Math.min(1.94 / size.x, 1.94 / size.y, 2.48 / Math.hypot(size.x, size.y));
      if (!Number.isFinite(k)) throw Error("Invalid SVG bounds");

      const face = new THREE.Group();
      for (const shape of shapes) {
        const geo = new THREE.ExtrudeGeometry(shape, {
          depth: 0.054 / k,
          bevelEnabled: true,
          bevelThickness: 0.01 / k,
          bevelSize: 0.008 / k,
          bevelSegments: 6,
          curveSegments: 28,
          steps: 1,
        });
        geo.translate(-center.x, -center.y, 0);
        geo.scale(k, k, k);
        geo.rotateX(Math.PI);
        geo.translate(0, 0, 0.052);
        const p = geo.attributes.position;
        const uv = geo.attributes.uv;
        for (let i = 0; i < p.count; i++) {
          uv.setXY(i, p.getX(i) / 2 + 0.5, p.getY(i) / 2 + 0.5);
        }
        uv.needsUpdate = true;
        geo.computeVertexNormals();
        const relief = new THREE.Mesh(geo, [stamp, stampEdge]);
        face.add(relief);
      }
      face.position.z = 0.109;
      logo.add(face);
      const back = face.clone(true);
      back.rotation.y = Math.PI;
      back.position.z = -0.109;
      logo.add(back);
    };

    (logoSvg
      ? Promise.resolve(logoSvg)
      : logoUrl
        ? fetch(logoUrl).then((r) => {
            if (!r.ok) throw Error("Logo unavailable");
            return r.text();
          })
        : Promise.resolve(VEILCASH_COIN_SVG)
    )
      .then(buildLogo)
      .catch(() => {
        if (!disposed) setFailed(true);
      });

    const light = new THREE.DirectionalLight(cool ? 0xf5f5f5 : 0xffefd0, 1.4);
    light.position.set(-4, 1, 3);
    scene.add(light);

    const rimLight = new THREE.DirectionalLight(cool ? 0xe5e5e5 : 0xffdf98, 0.38);
    rimLight.position.set(3, 4, -2);
    scene.add(rimLight);

    const soft = glowTexture();
    const star = glowTexture(true);

    const glowMat = new THREE.SpriteMaterial({
      map: soft,
      color: new THREE.Color(color).lerp(tint, 0.42),
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const haze = new THREE.Sprite(glowMat);
    haze.position.set(-0.48, -0.18, -0.85);
    haze.scale.set(4.7, 4.4, 1);
    scene.add(haze);

    const glintMat = new THREE.SpriteMaterial({
      map: star,
      color: tint,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const glint = new THREE.Sprite(glintMat);
    glint.scale.set(0.52, 1.8, 1);
    scene.add(glint);

    const flareMat = new THREE.SpriteMaterial({
      map: soft,
      color: tint,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const flare = new THREE.Sprite(flareMat);
    flare.scale.set(2.35, 2.35, 1);
    scene.add(flare);

    let seed = 923;
    const rnd = () => {
      seed = (1664525 * seed + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const count = 1050;
    const pos = new Float32Array(count * 3);
    const sz = new Float32Array(count);
    const alpha = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = rnd() * TAU;
      const r = Math.pow(rnd(), 0.67) * 3.05;
      pos.set([Math.cos(a) * r, Math.sin(a) * r, (rnd() - 0.5) * 3], i * 3);
      sz[i] = 0.8 + Math.pow(rnd(), 3) * 2.1;
      alpha[i] = 0.18 + Math.pow(rnd(), 2) * 0.78;
    }

    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    dustGeo.setAttribute("aSize", new THREE.BufferAttribute(sz, 1));
    dustGeo.setAttribute("aAlpha", new THREE.BufferAttribute(alpha, 1));

    const dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPulse: { value: 0 },
        uColor: { value: new THREE.Color(cool ? "#f3f2ee" : "#fff0c4") },
        uDpr: { value: renderer.getPixelRatio() },
      },
      vertexShader:
        "attribute float aSize;attribute float aAlpha;varying float vAlpha;uniform float uTime;uniform float uPulse;uniform float uDpr;void main(){vec3 p=position; p.xy*=1.+uPulse*.20;p.x+=.035*sin(uTime*.4+p.y*5.);p.y+=.045*sin(uTime*.3+p.z*6.);vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;gl_PointSize=aSize*uDpr*6./(-mv.z);vAlpha=aAlpha*(.78+.22*sin(uTime*.64+p.z*9.))*(1.+uPulse*.7);}",
      fragmentShader:
        "varying float vAlpha;uniform vec3 uColor;void main(){float d=length(gl_PointCoord-.5)*2.;float a=(1.-smoothstep(.28,.77,d))*.84+exp(-d*d*13.)*.16;gl_FragColor=vec4(uColor,vAlpha*a);}",
    });
    const dust = new THREE.Points(dustGeo, dustMat);
    scene.add(dust);

    const sparkles: THREE.Sprite[] = [];
    for (let i = 0; i < 14; i++) {
      const a = rnd() * TAU;
      const r = 1.35 + rnd() * 1.45;
      const sm = new THREE.SpriteMaterial({
        map: i % 4 === 0 ? star : soft,
        color: new THREE.Color("#fff7e2"),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const sp = new THREE.Sprite(sm);
      sp.position.set(Math.cos(a) * r, Math.sin(a) * r, (rnd() - 0.5) * 1.8);
      const q = 0.014 + rnd() * 0.028;
      sp.scale.set(q, i % 4 === 0 ? q * 1.85 : q, 1);
      sparkles.push(sp);
      scene.add(sp);
    }

    const pulseMat = new THREE.SpriteMaterial({
      map: soft,
      color: tint,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const pulseGlow = new THREE.Sprite(pulseMat);
    pulseGlow.position.z = 0.42;
    pulseGlow.scale.set(3.2, 3.2, 1);
    scene.add(pulseGlow);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pulseAge = 10;
    let travel = 0;
    let hitCoin = false;
    const triggerPulse = () => {
      pulseAge = 0;
    };

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.65, Math.sqrt(2200000 / (w * h)));
      renderer.setPixelRatio(dpr);
      composer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      composer.setSize(w, h);
      dustMat.uniforms.uDpr.value = dpr;
      camera.aspect = w / h;
      camera.position.z = 9.21 * Math.max(1, 1 / camera.aspect);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let visible = true;
    let activePointer: number | null = null;
    let previousX = 0;
    let previousY = 0;
    let lastPointer = 0;
    let yaw = pose.current.yaw;
    let pitch = pose.current.pitch;
    let velocity = 0;
    let pitchVelocity = 0;
    let dragTarget = pose.current.yaw;
    let pitchTarget = pose.current.pitch;

    const down = (e: PointerEvent) => {
      if (!controls.current.interactive || activePointer !== null || e.button !== 0) return;
      const rect = el.getBoundingClientRect();
      pointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointer, camera);
      hitCoin = raycaster.intersectObject(body).length > 0;
      travel = 0;
      activePointer = e.pointerId;
      el.setPointerCapture(e.pointerId);
      previousX = e.clientX;
      previousY = e.clientY;
      lastPointer = performance.now();
      dragTarget = yaw;
      pitchTarget = pitch;
      velocity = 0;
      pitchVelocity = 0;
      el.style.cursor = "grabbing";
    };

    const move = (e: PointerEvent) => {
      if (activePointer !== e.pointerId) return;
      const now = performance.now();
      const delta = (e.clientX - previousX) * 0.009;
      const dy = (e.clientY - previousY) * 0.009;
      travel += Math.hypot(e.clientX - previousX, e.clientY - previousY);
      dragTarget += delta;
      pitchTarget += dy;
      velocity = THREE.MathUtils.clamp(delta / Math.max(0.012, (now - lastPointer) / 1000), -6, 6);
      pitchVelocity = THREE.MathUtils.clamp(dy / Math.max(0.012, (now - lastPointer) / 1000), -6, 6);
      previousX = e.clientX;
      previousY = e.clientY;
      lastPointer = now;
    };

    const up = (e: PointerEvent) => {
      if (activePointer !== e.pointerId) return;
      if (performance.now() - lastPointer > 100) {
        velocity = 0;
        pitchVelocity = 0;
      }
      if (e.type === "pointerup" && hitCoin && travel < 7 && !motion.matches) triggerPulse();
      activePointer = null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      el.style.cursor = controls.current.interactive ? "grab" : "default";
    };

    const keydown = (e: KeyboardEvent) => {
      if (controls.current.interactive && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        if (!motion.matches) triggerPulse();
        return;
      }
      if (
        !controls.current.interactive ||
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
      ) {
        return;
      }
      e.preventDefault();
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        yaw += (e.key === "ArrowRight" ? 1 : -1) * 0.28;
      } else {
        pitch += (e.key === "ArrowDown" ? 1 : -1) * 0.28;
      }
      dragTarget = yaw;
      pitchTarget = pitch;
      velocity = 0;
      pitchVelocity = 0;
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up);
    el.addEventListener("keydown", keydown);

    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
    });
    io.observe(el);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

    let frame = 0;
    let t = 0;
    let last = performance.now();

    const render = (now: number) => {
      frame = requestAnimationFrame(render);
      const dt = Math.min((now - last) / 1000, 0.065);
      last = now;
      if (!visible || document.hidden) return;

      const auto = motion.matches ? 0 : (controls.current.speed / 0.65) * (TAU / 13.334);
      if (activePointer !== null) {
        yaw = THREE.MathUtils.damp(yaw, dragTarget, 24, dt);
        pitch = THREE.MathUtils.damp(pitch, pitchTarget, 24, dt);
      } else {
        velocity = THREE.MathUtils.damp(velocity, auto, 4, dt);
        yaw += velocity * dt;
        pitchVelocity = THREE.MathUtils.damp(pitchVelocity, 0, 5, dt);
        pitch += pitchVelocity * dt;
        dragTarget = yaw;
        pitchTarget = pitch;
      }

      if (!motion.matches) t += dt;
      pulseAge += dt;
      const burst =
        pulseAge < 1.6
          ? Math.sin((Math.PI * Math.min(1, pulseAge / 0.27)) / 2) * Math.exp(-pulseAge * 3.6)
          : 0;
      pose.current = { yaw, pitch };

      coin.rotation.set(pitch, yaw, -0.37 + burst * 0.025, "YXZ");
      coin.scale.setScalar(1 + burst * 0.035);
      scene.environmentRotation.y = -0.23;
      scene.environmentRotation.z = -0.38;
      light.position.set(-4, 1.5, 3);
      coin.updateMatrixWorld(true);

      const facing = Math.cos(yaw) * Math.cos(pitch);
      const front = THREE.MathUtils.smoothstep(Math.abs(facing), 0.1, 0.95);
      glint.position.set(0.66, 0.36, 0.15);
      glintMat.opacity = 0.17 * front;
      flare.position.set(-1.06, -0.48, 0.21);
      flareMat.opacity = 0.03 + 0.22 * front;
      glowMat.opacity = 0.08 + 0.05 * front;
      dustMat.uniforms.uTime.value = t;
      dustMat.uniforms.uPulse.value = burst;
      dust.rotation.z = t * 0.012;
      pulseMat.opacity = burst * 0.28;
      pulseGlow.scale.setScalar(3.1 + burst * 0.75);

      for (let i = 0; i < sparkles.length; i++) {
        const sp = sparkles[i];
        const phase = (t * 0.19 + i * 0.173) % 1;
        const twinkle = Math.pow(Math.max(0, Math.sin(phase * Math.PI)), 12);
        sp.material.opacity = (motion.matches ? 0.1 : twinkle * 0.78) + burst * 0.16;
        sp.position.y += motion.matches ? 0 : Math.sin(t * 0.55 + i) * dt * 0.018;
      }

      composer.render();
    };
    frame = requestAnimationFrame(render);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      io.disconnect();
      ro.disconnect();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("lostpointercapture", up);
      el.removeEventListener("keydown", keydown);
      const gs = new Set<THREE.BufferGeometry>();
      const ms = new Set<THREE.Material>();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          gs.add(o.geometry);
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) ms.add(m);
        } else if (o instanceof THREE.Sprite) {
          ms.add(o.material);
        }
      });
      gs.forEach((g) => g.dispose());
      ms.add(stamp);
      ms.add(stampEdge);
      ms.forEach((m) => m.dispose());
      grain.dispose();
      soft.dispose();
      star.dispose();
      env.dispose();
      bloom.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [logoUrl, logoSvg, color]);

  return (
    <div
      role={interactive ? "group" : "img"}
      aria-label={label}
      className={className}
      style={{
        position: "relative",
        isolation: "isolate",
        overflow: "visible",
        width: "100%",
        aspectRatio: "1 / 1",
        background,
      }}
    >
      <div
        ref={host}
        role={interactive ? "region" : undefined}
        aria-label={
          interactive ? "Drag or use arrow keys to rotate. Press Enter for a light pulse." : undefined
        }
        tabIndex={interactive ? 0 : undefined}
        style={{
          position: "absolute",
          inset: "-22%",
          cursor: interactive ? "grab" : "default",
          touchAction: interactive ? "none" : "auto",
          maskImage:
            "radial-gradient(ellipse closest-side at center,black 47%,rgba(0,0,0,.98) 58%,rgba(0,0,0,.77) 69%,rgba(0,0,0,.36) 82%,rgba(0,0,0,.09) 92%,transparent 100%)",
        }}
      />
      {failed && (
        <div
          style={{
            position: "absolute",
            inset: "18%",
            borderRadius: "50%",
            display: "grid",
            placeItems: "center",
            background: `linear-gradient(145deg,#fff1bc,${color},#4f330a)`,
            border: "4px double #f1d491",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={
              logoSvg || !logoUrl
                ? "data:image/svg+xml," + encodeURIComponent(logoSvg || VEILCASH_COIN_SVG)
                : logoUrl
            }
            alt="VeilCash emblem"
            style={{ width: "62%" }}
          />
        </div>
      )}
    </div>
  );
}

export default LogoMint;
