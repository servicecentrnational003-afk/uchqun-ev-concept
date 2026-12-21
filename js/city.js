// UCHQUN — night Tashkent built from OpenStreetMap data, with a live car-sharing fleet.
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

const Q = 0.5; // stored int16 units → metres
const LAT0 = 41.3125, LON0 = 69.265, KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KY = 110540;
export const geo = (lat, lon) => [(lon - LON0) * KX, (lat - LAT0) * KY]; // → [east, north] metres

const C = {
  sky: 0x04060c, fog: 0x070b16,
  spark: new THREE.Color('#ff9a3c'), sparkHot: new THREE.Color('#ffd9a0'),
  busy: new THREE.Color('#dfe8ff'), charge: new THREE.Color('#9dffb0'),
};

/* ---------------------------------------------------------------- data */
async function bin(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return new DataView(await r.arrayBuffer()); }

function parseRoads(dv) {
  let o = 4; const nN = dv.getUint32(o, true), nE = dv.getUint32(o + 4, true); o += 8;
  const nodes = new Float32Array(nN * 2);
  for (let i = 0; i < nN * 2; i++) { nodes[i] = dv.getInt16(o, true) * Q; o += 2; }
  const ea = new Uint32Array(nE), eb = new Uint32Array(nE), ec = new Uint8Array(nE);
  for (let i = 0; i < nE; i++) { ea[i] = dv.getUint32(o, true); eb[i] = dv.getUint32(o + 4, true); ec[i] = dv.getUint8(o + 8); o += 9; }
  return { nodes, ea, eb, ec, nN, nE };
}
function parseBuildings(dv) {
  let o = 4; const n = dv.getUint32(o, true); o += 4; const list = [];
  for (let i = 0; i < n; i++) {
    const np = dv.getUint16(o, true), h = dv.getUint16(o + 2, true) / 10; o += 4;
    const pts = new Float32Array(np * 2);
    for (let k = 0; k < np * 2; k++) { pts[k] = dv.getInt16(o, true) * Q; o += 2; }
    list.push({ pts, h });
  }
  return list;
}
function parseWater(dv) {
  let o = 4; const n = dv.getUint32(o, true); o += 4; const list = [];
  for (let i = 0; i < n; i++) {
    const kind = dv.getUint8(o), np = dv.getUint16(o + 1, true); o += 3;
    const pts = new Float32Array(np * 2);
    for (let k = 0; k < np * 2; k++) { pts[k] = dv.getInt16(o, true) * Q; o += 2; }
    list.push({ kind, pts });
  }
  return list;
}

/* ---------------------------------------------------------------- shaders */
const FOG_GLSL = `
  uniform vec3 uFog; uniform float uFogD;
  vec3 fogMix(vec3 c, float d){ float f = 1.0 - exp(-pow(d*uFogD, 2.0)); return mix(c, uFog, clamp(f,0.,1.)); }`;
// baked street-light map: every lamp of the city splatted from above
const LIGHT_GLSL = `
  uniform sampler2D uLight; uniform float uLH;
  const vec3 SODIUM = vec3(1.,.58,.26);
  const vec3 AMB = vec3(.03,.038,.06);
  vec3 lmap(vec3 w){ vec2 uv = vec2(w.x, -w.z)/uLH*.5+.5; vec3 l = texture2D(uLight, clamp(uv, 0., 1.)).rgb;
    return l * (1. - smoothstep(.97, 1., max(abs(uv.x-.5), abs(uv.y-.5))*2.)); }
  float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
  float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hh(i),hh(i+vec2(1.,0.)),f.x), mix(hh(i+vec2(0.,1.)),hh(i+1.),f.x), f.y); }`;
const VS_WORLD = `varying vec3 vW; varying float vD;
  void main(){ vec4 w = modelMatrix*vec4(position,1.); vW=w.xyz; vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv; }`;

const buildingMat = (uni) => new THREE.ShaderMaterial({
  uniforms: uni, side: THREE.DoubleSide,
  vertexShader: `
    attribute float aId; attribute float aU; attribute float aWall;
    varying vec3 vW; varying vec3 vN; varying float vId; varying float vU; varying float vWall; varying float vD;
    void main(){
      vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vN = normal; vId = aId; vU = aU; vWall = aWall;
      vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `
    uniform float uTime; uniform float uNight; ${FOG_GLSL} ${LIGHT_GLSL}
    varying vec3 vW; varying vec3 vN; varying float vId; varying float vU; varying float vWall; varying float vD;
    void main(){
      vec3 L = lmap(vW);
      vec3 n = normalize(vN);
      float r0 = hh(vec2(vId*.731, 7.1)), r1 = hh(vec2(vId*.193, 3.3));
      // Tashkent palette: cream concrete, grey panel blocks, ochre brick, white stone
      vec3 alb = r0 < .34 ? vec3(.62,.55,.44) : r0 < .62 ? vec3(.46,.46,.47) : r0 < .8 ? vec3(.56,.4,.29) : vec3(.72,.7,.66);
      alb *= .72 + .45*r1;
      float moon = max(dot(n, normalize(vec3(-.4,.8,.3))), 0.);
      vec3 amb = AMB*(.55 + .9*moon);
      vec3 col;
      // derivatives outside branches
      float aa = smoothstep(.45, 1.1, max(fwidth(vU/3.0), fwidth(vW.y/3.3)));
      if (vWall > .5) {
        float up = exp(-max(vW.y-1.,0.)/13.);
        vec3 wall = alb*(amb + vec3(.035,.026,.02) + L*SODIUM*2.4*up);
        vec2 cell = vec2(floor(vU/3.0), floor((vW.y-.8)/3.3));
        vec2 f = vec2(fract(vU/3.0), fract((vW.y-.8)/3.3));
        float above = step(.5, cell.y);
        float win = step(.2,f.x)*step(f.x,.8)*step(.27,f.y)*step(f.y,.8)*above;
        float seam = (1.-smoothstep(0.,.03,f.y))*above;
        float r = hh(cell + vId*1.37);
        float on = step(.68 - .14*uNight, r);
        vec3 warm = mix(vec3(1.,.6,.27), vec3(1.,.82,.55), hh(cell*3.1+vId));
        vec3 tv = vec3(.5,.62,1.);
        vec3 wc = mix(warm, tv, step(.92, hh(cell.yx+vId*.7)));
        vec3 glass = vec3(.006,.008,.013) + L*SODIUM*.3*up;
        vec3 near = mix(wall*(1.-.4*seam), glass, win) + win*on*wc*(.4+.6*r)*.78;
        vec3 far = mix(wall, glass, .34) + vec3(1.,.7,.42)*.06*step(1.6, vW.y);
        col = mix(near, far, aa);
        col *= .7 + .3*smoothstep(0., 3., vW.y);
      } else {
        col = alb*.45*(amb*1.3 + L*SODIUM*.1);
      }
      gl_FragColor = vec4(fogMix(col, vD), 1.0);
    }`,
});

const roadMat = (uni) => new THREE.ShaderMaterial({
  uniforms: uni, side: THREE.DoubleSide, depthWrite: false,
  vertexShader: `
    attribute float aU; attribute float aCls; attribute float aV;
    varying float vU; varying float vCls; varying float vV; varying float vD; varying vec3 vW;
    void main(){ vU=aU; vCls=aCls; vV=aV; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv; }`,
  fragmentShader: `
    uniform float uTime; ${FOG_GLSL} ${LIGHT_GLSL}
    varying float vU; varying float vCls; varying float vV; varying float vD; varying vec3 vW;
    float cover(float d, float lw, float fw){ return (1.-smoothstep(lw*.5-fw*.5, lw*.5+fw*.5, d)) * clamp(lw/fw, 0., 1.); }
    void main(){
      vec3 L = lmap(vW);
      float hw = vCls < .5 ? 13. : vCls < 1.5 ? 9. : vCls < 2.5 ? 5.5 : 3.;
      float m = vV*hw; float fm = max(fwidth(m), 1e-3); float fu = max(fwidth(vU), 1e-3);
      float dA = mix(step(fract(vU/12.), .45), .45, clamp(fu/3., 0., 1.));
      float dB = mix(step(fract(vU/9.), .35), .35, clamp(fu/3., 0., 1.));
      float mk = 0.;
      if (vCls < .5) { mk = max(cover(abs(abs(m)-.35), .16, fm), cover(abs(abs(m)-hw*.5), .15, fm)*dB); mk = max(mk, cover(abs(abs(m)-(hw-.8)), .2, fm)); }
      else if (vCls < 1.5) { mk = max(cover(abs(m), .15, fm)*dA, cover(abs(abs(m)-hw*.5), .12, fm)*dB); mk = max(mk, cover(abs(abs(m)-(hw-.6)), .15, fm)); }
      else if (vCls < 2.5) { mk = cover(abs(m), .12, fm)*dA; }
      float grit = mix(vn(vW.xz*.7), .5, clamp(fm*2., 0., 1.));
      vec3 asph = vec3(.05,.05,.055) * (.85 + .3*grit) * (vCls > 2.5 ? 1.2 : 1.);
      vec3 alb = mix(asph, vec3(.6,.6,.56), mk*.7);
      vec3 col = alb*(AMB*.8 + L*SODIUM*3.2);
      // soft specular sheen of wet-looking asphalt under lamps
      col += L*SODIUM*.06*(1.-abs(vV));
      gl_FragColor = vec4(fogMix(col, vD), 1.);
    }`,
});

const waterMat = (uni) => new THREE.ShaderMaterial({
  uniforms: uni, side: THREE.DoubleSide, depthWrite: false,
  vertexShader: `attribute float aU; varying float vU; varying vec3 vW; varying float vD;
    void main(){ vU=aU; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv; }`,
  fragmentShader: `uniform float uTime; ${FOG_GLSL} ${LIGHT_GLSL} varying float vU; varying vec3 vW; varying float vD;
    void main(){ vec3 L = lmap(vW); float s = .5+.5*sin(vW.x*.09 + vW.z*.07 + uTime*.9) * sin(vU*.05 - uTime*1.3);
      vec3 col = vec3(.004,.012,.02) + L*SODIUM*(.35+.9*s)*.8 + vec3(.008,.014,.028)*s;
      gl_FragColor = vec4(fogMix(col,vD),1.); }`,
});

// bare ground / parks: mottled earth lit by the street lamps
const groundMat = (uni, green) => new THREE.ShaderMaterial({
  uniforms: uni, depthWrite: false, side: THREE.DoubleSide,
  vertexShader: VS_WORLD,
  fragmentShader: `${FOG_GLSL} ${LIGHT_GLSL} varying vec3 vW; varying float vD;
    void main(){ vec3 L = lmap(vW);
      float fa = clamp(fwidth(vW.x)/9., 0., 1.);
      float n = mix(vn(vW.xz/70.)*.6 + vn(vW.xz/19.)*.4, .5, fa);
      vec3 alb = ${green ? 'mix(vec3(.02,.04,.018), vec3(.04,.07,.028), n)' : 'mix(vec3(.045,.04,.036), vec3(.085,.075,.062), n)'};
      vec3 col = alb*(AMB + L*SODIUM*2.6);
      gl_FragColor = vec4(fogMix(col, vD), 1.); }`,
});

const treeMat = (uni) => new THREE.ShaderMaterial({
  uniforms: uni,
  vertexShader: `varying vec3 vW; varying vec3 vN; varying float vD; varying float vS; varying vec3 vB;
    void main(){ vec4 w = modelMatrix*instanceMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix*instanceMatrix)*normal);
      vB = (modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz; vS = fract(sin(vB.x*.131+vB.z*.071)*43758.5);
      vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv; }`,
  fragmentShader: `${FOG_GLSL} ${LIGHT_GLSL} varying vec3 vW; varying vec3 vN; varying float vD; varying float vS; varying vec3 vB;
    void main(){ vec3 L = lmap(vB); vec3 n = normalize(vN);
      vec3 alb = mix(vec3(.025,.05,.02), vec3(.06,.085,.03), vS);
      float under = .55 - .45*n.y;
      vec3 col = alb*(AMB*(.6+.6*max(n.y,0.)) + L*SODIUM*3.*under);
      gl_FragColor = vec4(fogMix(col, vD), 1.); }`,
});

/* ---------------------------------------------------------------- geometry builders */
function buildBuildings(list, onProgress) {
  // count first
  let nWallV = 0, nRoofV = 0, nRoofI = 0;
  const roofs = [];
  for (const b of list) { const n = b.pts.length / 2; nWallV += n * 4; }
  const pos = [], nor = [], id = [], uu = [], wall = [], idx = [];
  let v = 0;
  for (let bi = 0; bi < list.length; bi++) {
    const { pts, h } = list[bi]; const n = pts.length / 2; let per = 0;
    for (let i = 0; i < n; i++) {
      const x1 = pts[i * 2], y1 = pts[i * 2 + 1], j = (i + 1) % n, x2 = pts[j * 2], y2 = pts[j * 2 + 1];
      const len = Math.hypot(x2 - x1, y2 - y1); const nx = (y2 - y1) / len, nz = (x2 - x1) / len; // outward for CCW
      // three: x=east, z=-north
      pos.push(x1, 0, -y1, x2, 0, -y2, x2, h, -y2, x1, h, -y1);
      for (let k = 0; k < 4; k++) { nor.push(nx, 0, nz); id.push(bi); wall.push(1); }
      uu.push(per, per + len, per + len, per);
      idx.push(v, v + 1, v + 2, v, v + 2, v + 3); v += 4; per += len;
    }
    // roof
    const contour = []; for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(pts[i * 2], pts[i * 2 + 1]));
    let tris; try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { tris = []; }
    for (let i = 0; i < n; i++) { pos.push(pts[i * 2], h, -pts[i * 2 + 1]); nor.push(0, 1, 0); id.push(bi); wall.push(0); uu.push(0); }
    for (const t of tris) idx.push(v + t[0], v + t[2], v + t[1]);
    v += n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aId', new THREE.Float32BufferAttribute(id, 1));
  g.setAttribute('aU', new THREE.Float32BufferAttribute(uu, 1));
  g.setAttribute('aWall', new THREE.Float32BufferAttribute(wall, 1));
  g.setIndex(v > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

const WIDTH = [26, 18, 11, 6];
function buildRoads(R) {
  const { nodes, ea, eb, ec, nE } = R;
  const pos = new Float32Array(nE * 4 * 3), u = new Float32Array(nE * 4), cls = new Float32Array(nE * 4), vv = new Float32Array(nE * 4);
  const idx = new Uint32Array(nE * 6);
  // running distance along each edge is local; stagger with hash so pulses don't sync
  for (let i = 0; i < nE; i++) {
    const a = ea[i], b = eb[i], c = ec[i];
    const x1 = nodes[a * 2], y1 = nodes[a * 2 + 1], x2 = nodes[b * 2], y2 = nodes[b * 2 + 1];
    const len = Math.hypot(x2 - x1, y2 - y1) || 1, w = WIDTH[c] / 2;
    const px = -(y2 - y1) / len * w, py = (x2 - x1) / len * w;
    const off = ((x1 * 0.37 + y1 * 0.61) % 997 + 997) % 997; // pseudo-continuous phase
    const y = 1.5 + (3 - c) * .4;
    const P = [x1 + px, y1 + py, x2 + px, y2 + py, x2 - px, y2 - py, x1 - px, y1 - py];
    for (let k = 0; k < 4; k++) { pos[(i * 4 + k) * 3] = P[k * 2]; pos[(i * 4 + k) * 3 + 1] = y; pos[(i * 4 + k) * 3 + 2] = -P[k * 2 + 1]; }
    u.set([off, off + len, off + len, off], i * 4); cls.fill(c, i * 4, i * 4 + 4); vv.set([1, 1, -1, -1], i * 4);
    idx.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4, i * 4 + 3, i * 4 + 2], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aU', new THREE.BufferAttribute(u, 1));
  g.setAttribute('aCls', new THREE.BufferAttribute(cls, 1));
  g.setAttribute('aV', new THREE.BufferAttribute(vv, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

function buildWater(list) {
  const pos = [], u = [], idx = []; let v = 0;
  for (const { kind, pts } of list) {
    const n = pts.length / 2;
    if (kind === 2) {
      const closed = pts[0] === pts[(n - 1) * 2] && pts[1] === pts[(n - 1) * 2 + 1];
      if (!closed || n < 4) continue;
      const contour = []; for (let i = 0; i < n - 1; i++) contour.push(new THREE.Vector2(pts[i * 2], pts[i * 2 + 1]));
      let tris; try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { continue; }
      for (const p of contour) { pos.push(p.x, .15, -p.y); u.push(0); }
      for (const t of tris) idx.push(v + t[0], v + t[2], v + t[1]);
      v += contour.length;
    } else {
      const w = kind === 1 ? 16 : 7; let d = 0;
      for (let i = 0; i < n - 1; i++) {
        const x1 = pts[i * 2], y1 = pts[i * 2 + 1], x2 = pts[i * 2 + 2], y2 = pts[i * 2 + 3];
        const len = Math.hypot(x2 - x1, y2 - y1) || 1, px = -(y2 - y1) / len * w, py = (x2 - x1) / len * w;
        pos.push(x1 + px, .15, -(y1 + py), x2 + px, .15, -(y2 + py), x2 - px, .15, -(y2 - py), x1 - px, .15, -(y1 - py));
        u.push(d, d + len, d + len, d); d += len;
        idx.push(v, v + 2, v + 1, v, v + 3, v + 2); v += 4;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aU', new THREE.Float32BufferAttribute(u, 1));
  g.setIndex(new THREE.Uint32BufferAttribute(idx, 1));
  return g;
}

function parseParks(dv) {
  let o = 4; const n = dv.getUint32(o, true); o += 4; const list = [];
  for (let i = 0; i < n; i++) { const np = dv.getUint16(o, true); o += 2; const pts = [];
    for (let k = 0; k < np; k++) { pts.push(new THREE.Vector2(dv.getInt16(o, true) * Q, dv.getInt16(o + 2, true) * Q)); o += 4; }
    list.push(pts); }
  return list;
}
// street lamps along every road; [x, y, class] triplets (metres, north-up)
function buildLamps(R) {
  const { nodes, ea, eb, ec, nE } = R; const out = []; const SP = [30, 32, 38, 52];
  for (let i = 0; i < nE; i++) {
    const c = ec[i], x1 = nodes[ea[i] * 2], y1 = nodes[ea[i] * 2 + 1], x2 = nodes[eb[i] * 2], y2 = nodes[eb[i] * 2 + 1];
    const len = Math.hypot(x2 - x1, y2 - y1); if (len < 1) continue;
    const ux = (x2 - x1) / len, uy = (y2 - y1) / len, px = -uy, py = ux, off = WIDTH[c] / 2 + 1, sp = SP[c];
    const ph = (((x1 * .71 + y1 * .37) % sp) + sp) % sp;
    for (let d = ph, k = 0; d < len; d += sp, k++) {
      const bx = x1 + ux * d, by = y1 + uy * d;
      if (c <= 1) out.push(bx + px * off, by + py * off, c, bx - px * off, by - py * off, c);
      else { const sd = k % 2 ? 1 : -1; out.push(bx + px * off * sd, by + py * off * sd, c); }
    }
  }
  return new Float32Array(out);
}
function buildParks(parks) {
  const pos = [], idx = [], tris = []; let v = 0, area = 0;
  for (const pts of parks) {
    let t; try { t = THREE.ShapeUtils.triangulateShape(pts, []); } catch (e) { continue; }
    for (const p of pts) pos.push(p.x, .08, -p.y);
    for (const f of t) {
      idx.push(v + f[0], v + f[2], v + f[1]);
      const a = pts[f[0]], b = pts[f[1]], c = pts[f[2]];
      const A = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2; area += A; tris.push(a, b, c, A);
    }
    v += pts.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return { geo: g, tris, area };
}
function buildTrees(park, R, cap) {
  const out = []; const r = (() => { let s = 99991; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  // parks: dense canopy
  const parkCap = cap * .6, dens = Math.min(1 / 75, parkCap / Math.max(park.area, 1));
  for (let i = 0; i < park.tris.length; i += 4) {
    const a = park.tris[i], b = park.tris[i + 1], c = park.tris[i + 2], A = park.tris[i + 3];
    let n = A * dens; n = Math.floor(n) + (r() < n % 1 ? 1 : 0);
    for (let k = 0; k < n; k++) { let u = r(), w = r(); if (u + w > 1) { u = 1 - u; w = 1 - w; }
      out.push(a.x + (b.x - a.x) * u + (c.x - a.x) * w, a.y + (b.y - a.y) * u + (c.y - a.y) * w, 3 + r() * 3.5); }
  }
  // boulevards: Tashkent's plane trees along the big streets
  const { nodes, ea, eb, ec, nE } = R;
  for (let i = 0; i < nE && out.length / 3 < cap; i++) {
    const c = ec[i]; if (c < 1 || c > 2) continue;
    const x1 = nodes[ea[i] * 2], y1 = nodes[ea[i] * 2 + 1], x2 = nodes[eb[i] * 2], y2 = nodes[eb[i] * 2 + 1];
    const len = Math.hypot(x2 - x1, y2 - y1); if (len < 4) continue;
    const ux = (x2 - x1) / len, uy = (y2 - y1) / len, off = WIDTH[c] / 2 + 4;
    for (let d = r() * 12; d < len; d += 12) for (const sd of [1, -1])
      out.push(x1 + ux * d - uy * off * sd, y1 + uy * d + ux * off * sd, 3.2 + r() * 2.2);
  }
  return new Float32Array(out.slice(0, cap * 3));
}

/* ---------------------------------------------------------------- fleet */
function makeGraph(R, maxCls) {
  const adj = Array.from({ length: R.nN }, () => []);
  for (let i = 0; i < R.nE; i++) if (R.ec[i] <= maxCls) { adj[R.ea[i]].push(R.eb[i]); adj[R.eb[i]].push(R.ea[i]); }
  // largest connected component
  const comp = new Int32Array(R.nN).fill(-1); let best = -1, bestN = 0, cid = 0;
  for (let s = 0; s < R.nN; s++) {
    if (comp[s] >= 0 || !adj[s].length) continue;
    let cnt = 0; const st = [s]; comp[s] = cid;
    while (st.length) { const a = st.pop(); cnt++; for (const b of adj[a]) if (comp[b] < 0) { comp[b] = cid; st.push(b); } }
    if (cnt > bestN) { bestN = cnt; best = cid; } cid++;
  }
  const inMain = []; for (let i = 0; i < R.nN; i++) if (comp[i] === best) inMain.push(i);
  return { adj, inMain, comp, best };
}

const rnd = (() => { let s = 1234567; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

export function createFleet(R, graph, count, parked, hubs) {
  const { nodes } = R, { adj, inMain } = graph;
  const cars = [];
  const NX = i => nodes[i * 2], NY = i => nodes[i * 2 + 1];
  for (let i = 0; i < count; i++) {
    const a = inMain[(rnd() * inMain.length) | 0];
    const nb = adj[a]; const b = nb[(rnd() * nb.length) | 0];
    const state = i < parked ? 'free' : (i < parked + hubs.length * 3 ? 'charge' : 'busy');
    const car = { id: i, a, b, t: rnd(), speed: 9 + rnd() * 8, state, x: 0, y: 0, dir: 0,
      battery: Math.round(state === 'charge' ? 20 + rnd() * 50 : 35 + rnd() * 64), trail: [], plate: 'UQ ' + String(100 + i).padStart(3, '0') };
    if (state === 'charge') { const h = hubs[i % hubs.length]; car.x = h[0] + (rnd() - .5) * 40; car.y = h[1] + (rnd() - .5) * 40; car.t = 0; }
    cars.push(car);
  }
  function place(c) {
    const x1 = NX(c.a), y1 = NY(c.a), x2 = NX(c.b), y2 = NY(c.b);
    const len = Math.hypot(x2 - x1, y2 - y1) || 1, nx = (y2 - y1) / len, ny = -(x2 - x1) / len; // right-hand lane
    c.x = x1 + (x2 - x1) * c.t + nx * 3.2; c.y = y1 + (y2 - y1) * c.t + ny * 3.2; c.dir = Math.atan2(y2 - y1, x2 - x1); c.len = len;
  }
  cars.forEach(c => { if (c.state !== 'charge') place(c); });
  function step(dt) {
    for (const c of cars) {
      if (c.state !== 'busy') continue;
      let d = c.speed * dt;
      while (d > 0) {
        const left = (1 - c.t) * c.len;
        if (d < left) { c.t += d / c.len; d = 0; }
        else {
          d -= left; const prev = c.a; c.a = c.b; const nb = adj[c.a];
          let nxt = nb[(rnd() * nb.length) | 0];
          if (nb.length > 1 && nxt === prev) nxt = nb[(nb.indexOf(prev) + 1 + ((rnd() * (nb.length - 1)) | 0)) % nb.length];
          c.b = nxt; c.t = 0; place(c);
          if (c.len < .5) { c.len = .5; }
        }
        place(c);
      }
    }
  }
  return { cars, step };
}

/* ---------------------------------------------------------------- main */
export async function createCity(canvas, opts = {}) {
  const mobile = opts.mobile;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 1.75));
  renderer.setClearColor(C.sky);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.35;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 30, 40000);
  const uni = { uTime: { value: 0 }, uFog: { value: new THREE.Color(.055, .042, .04) }, uFogD: { value: 1 / 10500 }, uLight: { value: null }, uLH: { value: 5800 }, uNight: { value: 1 }, uPulse: { value: 1 } };

  const progress = opts.onProgress || (() => {});
  progress(.05);
  const [rdv, bdv, wdv, pdv, metro] = await Promise.all([bin('data/roads.bin'), bin('data/buildings.bin'), bin('data/water.bin'), bin('data/parks.bin'), fetch('data/metro.json').then(r => r.json())]);
  progress(.35);
  const R = parseRoads(rdv), B = parseBuildings(bdv), W = parseWater(wdv), P = parseParks(pdv);
  await new Promise(r => setTimeout(r, 0));

  // street-light map: splat every lamp into a top-down texture once
  const lamps = buildLamps(R), nLamps = lamps.length / 3;
  {
    const LMS = mobile ? 2048 : 4096, mpp = 2 * uni.uLH.value / LMS;
    const rt = new THREE.WebGLRenderTarget(LMS, LMS, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(lamps, 3));
    const mk = (radius, gain, k) => new THREE.Points(lg, new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
      uniforms: { uLH: uni.uLH },
      vertexShader: `uniform float uLH; varying float vG; void main(){ float c = position.z; vG = c < 1.5 ? 1. : c < 2.5 ? .8 : .6;
        gl_Position = vec4(position.xy/uLH, 0., 1.); gl_PointSize = ${(2 * radius / mpp).toFixed(2)} * (c < 1.5 ? 1. : .78); }`,
      fragmentShader: `varying float vG; void main(){ float r = length(gl_PointCoord-.5)*2.; if (r > 1.) discard; float a = exp(-r*r*${k.toFixed(1)}) * ${gain.toFixed(3)} * vG; gl_FragColor = vec4(vec3(a), 1.); }` }));
    const ls = new THREE.Scene(); const p1 = mk(17, .3, 4), p2 = mk(60, .03, 3); p1.frustumCulled = p2.frustumCulled = false; ls.add(p2, p1);
    renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(ls, camera);
    renderer.setRenderTarget(null); renderer.setClearColor(C.sky);
    uni.uLight.value = rt.texture;
  }
  // sky: haze glow of the city at the horizon, stars, Chimgan/Chatkal ridge to the north-east
  const sky = new THREE.Mesh(new THREE.SphereGeometry(20000, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: uni,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `uniform vec3 uFog; varying vec3 vDir;
      float h1(float x){ return fract(sin(x*127.1)*43758.5453); }
      float n1(float x){ float i=floor(x), f=fract(x); f=f*f*(3.-2.*f); return mix(h1(i), h1(i+1.), f); }
      float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453); }
      void main(){ vec3 d = normalize(vDir); float e = d.y;
        vec3 zen = vec3(.004,.007,.018);
        vec3 col = mix(uFog*1.25, zen, smoothstep(-.01, .45, e));
        vec3 sp = floor(d*420.); float st = h3(sp); col += vec3(.75,.8,1.) * step(.9965, st) * smoothstep(.05,.3,e) * (.4+.6*h3(sp+1.));
        float az = atan(d.x, -d.z);
        float m = .004 + .03*pow(max(0., cos(az - 1.05)), 1.6) * (.55 + .45*n1(az*5.)) + .004*n1(az*23.) + .0015*n1(az*71.);
        if (e < m) { float t = clamp(e/m, 0., 1.); col = mix(uFog*.7, vec3(.012,.014,.022), t); col += vec3(.06,.065,.08)*step(.86, t)*step(.02, m); }
        if (e < 0.) col = uFog;
        gl_FragColor = vec4(col, 1.); }` }));
  sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);

  // ground
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), groundMat(uni, false));
  ground.rotation.x = -Math.PI / 2; ground.renderOrder = -3; scene.add(ground);
  const park = buildParks(P);
  { const pm = new THREE.Mesh(park.geo, groundMat(uni, true)); pm.renderOrder = -2.5; scene.add(pm); }
  { const wm = new THREE.Mesh(buildWater(W), waterMat(uni)); wm.renderOrder = -2; scene.add(wm); }
  progress(.45);
  const roads = new THREE.Mesh(buildRoads(R), roadMat(uni)); roads.frustumCulled = false; roads.renderOrder = -1; scene.add(roads);
  progress(.55);
  await new Promise(r => setTimeout(r, 0));
  const bGeo = buildBuildings(B); progress(.85);
  const buildings = new THREE.Mesh(bGeo, buildingMat(uni)); scene.add(buildings);
  // trees
  {
    const T = buildTrees(park, R, mobile ? 26000 : 75000), nT = T.length / 3;
    const tg = new THREE.IcosahedronGeometry(1, mobile ? 0 : 1);
    const tm = new THREE.InstancedMesh(tg, treeMat(uni), nT); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), ax = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < nT; i++) { const r = T[i * 3 + 2]; q.setFromAxisAngle(ax, i * 2.399); sc.set(r, r * 1.15, r); ps.set(T[i * 3], r * 1.15 + 2, -T[i * 3 + 1]); m4.compose(ps, q, sc); tm.setMatrixAt(i, m4); }
    tm.computeBoundingSphere(); scene.add(tm);
  }
  // the lamps themselves: thousands of sodium points, the way a city looks from a plane
  {
    const lp = new Float32Array(nLamps * 3); for (let i = 0; i < nLamps; i++) { lp[i * 3] = lamps[i * 3]; lp[i * 3 + 1] = 9; lp[i * 3 + 2] = -lamps[i * 3 + 1]; }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    const pts = new THREE.Points(lg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...uni, uPx: { value: renderer.getPixelRatio() } },
      vertexShader: `uniform float uPx; varying float vK; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); gl_Position = projectionMatrix*mv;
        float s = 900./-mv.z; vK = clamp(s/2.2, .3, 1.); gl_PointSize = uPx*clamp(s, 1.6, 7.); }`,
      fragmentShader: `varying float vK; void main(){ float r = length(gl_PointCoord-.5)*2.; float a = exp(-r*r*5.); gl_FragColor = vec4(vec3(1.,.64,.32)*a*1.9*vK, 1.); }` }));
    pts.frustumCulled = false; scene.add(pts);
  }

  // metro: light pillars
  const metroPts = metro.map(m => [m.x, m.y]);
  {
    const geo = new THREE.CylinderGeometry(6, 6, 1, 12, 1, true); geo.translate(0, .5, 0);
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: uni,
      vertexShader: 'varying float vY; void main(){ vY=position.y; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.); }',
      fragmentShader: 'uniform float uTime; varying float vY; void main(){ float a=(1.-vY)*(.5+.5*sin(uTime*2.+vY*6.)); gl_FragColor=vec4(vec3(.35,.6,1.)*a*.55,1.); }' });
    const im = new THREE.InstancedMesh(geo, mat, metroPts.length); const m4 = new THREE.Matrix4();
    metroPts.forEach((p, i) => { m4.makeScale(1, 150, 1); m4.setPosition(p[0], 0, -p[1]); im.setMatrixAt(i, m4); });
    scene.add(im);
  }

  // charging hubs (fictional), on real places
  const HUBS = [geo(41.3466, 69.2847) /* Minor */, geo(41.3141, 69.2484) /* Tashkent City */, geo(41.2951, 69.2725) /* Mustaqillik */, geo(41.3260, 69.2280) /* Chorsu */, geo(41.2880, 69.2140) /* Chilonzor */]
    .map(p => [p[0], p[1]]);
  {
    const geo2 = new THREE.CylinderGeometry(14, 14, 1, 24, 1, true); geo2.translate(0, .5, 0);
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: uni,
      vertexShader: 'varying float vY; void main(){ vY=position.y; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.); }',
      fragmentShader: 'uniform float uTime; varying float vY; void main(){ float a=pow(1.-vY,2.)*(.6+.4*sin(uTime*3.-vY*20.)); gl_FragColor=vec4(vec3(.5,1.,.6)*a*.75,1.); }' });
    const im = new THREE.InstancedMesh(geo2, mat, HUBS.length); const m4 = new THREE.Matrix4();
    HUBS.forEach((p, i) => { m4.makeScale(1, 280, 1); m4.setPosition(p[0], 0, -p[1]); im.setMatrixAt(i, m4); });
    scene.add(im);
  }

  // fleet
  const graph = makeGraph(R, 2);
  const COUNT = mobile ? 260 : 520, PARKED = mobile ? 60 : 110;
  const fleet = createFleet(R, graph, COUNT, PARKED, HUBS);
  const TRAIL = 16; const TAIL = new THREE.Color(1, .1, .06);
  const carPos = new Float32Array(COUNT * 3), carCol = new Float32Array(COUNT * 3), carSize = new Float32Array(COUNT);
  const carGeo = new THREE.BufferGeometry();
  carGeo.setAttribute('position', new THREE.BufferAttribute(carPos, 3));
  carGeo.setAttribute('color', new THREE.BufferAttribute(carCol, 3));
  carGeo.setAttribute('aSize', new THREE.BufferAttribute(carSize, 1));
  const carMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...uni, uPx: { value: renderer.getPixelRatio() } },
    vertexShader: `attribute float aSize; varying vec3 vC; uniform float uPx; uniform float uTime;
      void main(){ vC=color; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv;
        gl_PointSize = aSize*uPx*clamp(2400./-mv.z, .7, 3.2); }`,
    fragmentShader: `varying vec3 vC; void main(){ vec2 d=gl_PointCoord-.5; float r=length(d); if(r>.5) discard;
      float core=smoothstep(.5,.0,r); gl_FragColor=vec4(vC*(core*core*1.6+core*.4),1.); }`, vertexColors: true });
  const carPts = new THREE.Points(carGeo, carMat); carPts.frustumCulled = false; scene.add(carPts);
  const bodyGeo = new THREE.BoxGeometry(4.6, 1.45, 1.9); bodyGeo.translate(0, .95, 0);
  const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.ShaderMaterial({ uniforms: uni,
    vertexShader: `varying vec3 vW; varying vec3 vN; varying float vD; void main(){ vec4 w = modelMatrix*instanceMatrix*vec4(position,1.); vW=w.xyz;
      vN = normalize(mat3(instanceMatrix)*normal); vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `${FOG_GLSL} ${LIGHT_GLSL} varying vec3 vW; varying vec3 vN; varying float vD;
      void main(){ vec3 L = lmap(vW); vec3 n = normalize(vN); vec3 alb = vec3(.16,.16,.17);
        vec3 col = alb*(AMB*(.6+.8*max(n.y,0.)) + L*SODIUM*(1.2+1.6*max(n.y,0.)));
        gl_FragColor = vec4(fogMix(col, vD), 1.); }` }), COUNT);
  bodies.frustumCulled = false; scene.add(bodies);
  const bm4 = new THREE.Matrix4(), bq = new THREE.Quaternion(), bs = new THREE.Vector3(1, 1, 1), bp = new THREE.Vector3(), bax = new THREE.Vector3(0, 1, 0);
  // trails
  const trPos = new Float32Array(COUNT * TRAIL * 2 * 3), trCol = new Float32Array(COUNT * TRAIL * 2 * 3);
  const trGeo = new THREE.BufferGeometry();
  trGeo.setAttribute('position', new THREE.BufferAttribute(trPos, 3)); trGeo.setAttribute('color', new THREE.BufferAttribute(trCol, 3));
  const trails = new THREE.LineSegments(trGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  trails.frustumCulled = false; scene.add(trails);

  // selection ring + user pin
  const ring = new THREE.Mesh(new THREE.RingGeometry(16, 22, 48), new THREE.MeshBasicMaterial({ color: C.sparkHot, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.visible = false; scene.add(ring);
  const ME = geo(41.3111, 69.2797); // Amir Temur square
  const pin = new THREE.Mesh(new THREE.RingGeometry(10, 13, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  pin.rotation.x = -Math.PI / 2; pin.position.set(ME[0], 1, -ME[1]); scene.add(pin);
  const pinDot = new THREE.Mesh(new THREE.CircleGeometry(6, 24), new THREE.MeshBasicMaterial({ color: 0xffffff })); pinDot.rotation.x = -Math.PI / 2; pinDot.position.set(ME[0], 1.2, -ME[1]); scene.add(pinDot);

  // post
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), mobile ? .5 : .65, .45, .55);
  composer.addPass(bloom); composer.addPass(new OutputPass());
  const fxaa = new ShaderPass(FXAAShader); composer.addPass(fxaa);

  // controls
  const controls = new MapControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = .08; controls.screenSpacePanning = false;
  controls.minDistance = 120; controls.maxDistance = 9000; controls.maxPolarAngle = 1.25;
  controls.target.set(ME[0], 0, -ME[1]); camera.position.set(ME[0] + 400, 6500, -ME[1] + 5200);
  controls.enabled = false;

  function resize() { const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false); composer.setSize(w, h); const pr = renderer.getPixelRatio(); fxaa.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr)); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  resize(); new ResizeObserver(resize).observe(canvas);

  // camera flights
  let flight = null;
  function flyTo(tx, ty, dist = 700, pitch = .9, yaw = null, dur = 2.4) {
    const from = { p: camera.position.clone(), t: controls.target.clone() };
    const curYaw = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
    const yw = yaw ?? curYaw;
    const to = { t: new THREE.Vector3(tx, 0, -ty) };
    to.p = new THREE.Vector3(tx + Math.sin(yw) * Math.sin(pitch) * dist, Math.cos(pitch) * dist, -ty + Math.cos(yw) * Math.sin(pitch) * dist);
    flight = { from, to, t: 0, dur };
  }
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  // picking (screen-space nearest free car)
  const v3 = new THREE.Vector3();
  function pick(clientX, clientY, maxPx = 26) {
    const r = canvas.getBoundingClientRect(); let best = null, bd = maxPx * maxPx;
    for (const c of fleet.cars) {
      if (c.state !== 'free') continue;
      v3.set(c.x, 2, -c.y).project(camera); if (v3.z > 1) continue;
      const sx = (v3.x * .5 + .5) * r.width + r.left, sy = (-v3.y * .5 + .5) * r.height + r.top;
      const d = (sx - clientX) ** 2 + (sy - clientY) ** 2; if (d < bd) { bd = d; best = c; }
    }
    return best;
  }
  let selected = null, hovered = null, follow = null;
  function select(c) { selected = c; ring.visible = !!c; if (c) flyTo(c.x, c.y, 420, .95, null, 2.2); }

  const clock = new THREE.Clock(); let simSpeed = 3.2, running = true;
  function frame() {
    if (!running) { requestAnimationFrame(frame); return; }
    const dt = Math.min(clock.getDelta(), .05), t = clock.elapsedTime;
    uni.uTime.value = t; sky.position.copy(camera.position);
    fleet.step(dt * simSpeed);
    // write cars
    for (let i = 0; i < COUNT; i++) {
      const c = fleet.cars[i];
      carPos[i * 3] = c.x; carPos[i * 3 + 1] = 12; carPos[i * 3 + 2] = -c.y;
      bq.setFromAxisAngle(bax, c.dir || 0); bp.set(c.x, 0, -c.y); bm4.compose(bp, bq, bs); bodies.setMatrixAt(i, bm4);
      const col = c.state === 'free' ? C.spark : c.state === 'charge' ? C.charge : C.busy;
      const pulse = c.state === 'free' ? .75 + .25 * Math.sin(t * 3 + i) : 1;
      const k = (c === selected || c === hovered) ? 1.6 : 1;
      carCol[i * 3] = col.r * pulse * k; carCol[i * 3 + 1] = col.g * pulse * k; carCol[i * 3 + 2] = col.b * pulse * k;
      carSize[i] = c.state === 'free' ? 19 : c.state === 'charge' ? 11 : 6;
      if (c === selected) carSize[i] = 24;
      // trail
      const tr = c.trail; if (c.state === 'busy' && (t - (c.lt || 0) > .09 || !tr.length)) { c.lt = t; tr.unshift(c.x, c.y); if (tr.length > TRAIL * 2 + 2) tr.length = TRAIL * 2 + 2; }
      if (c.state === 'busy' && tr.length) { tr[0] = c.x; tr[1] = c.y; }
      for (let k2 = 0; k2 < TRAIL; k2++) {
        const o = (i * TRAIL + k2) * 6;
        if (tr.length >= (k2 + 2) * 2) {
          trPos[o] = tr[k2 * 2]; trPos[o + 1] = 2; trPos[o + 2] = -tr[k2 * 2 + 1];
          trPos[o + 3] = tr[k2 * 2 + 2]; trPos[o + 4] = 2; trPos[o + 5] = -tr[k2 * 2 + 3];
          const f1 = (1 - k2 / TRAIL) * 1.4, f2 = (1 - (k2 + 1) / TRAIL) * 1.4;
          trCol[o] = TAIL.r * f1; trCol[o + 1] = TAIL.g * f1; trCol[o + 2] = TAIL.b * f1;
          trCol[o + 3] = TAIL.r * f2; trCol[o + 4] = TAIL.g * f2; trCol[o + 5] = TAIL.b * f2;
        } else { trPos.fill(0, o, o + 6); trCol.fill(0, o, o + 6); }
      }
    }
    bodies.instanceMatrix.needsUpdate = true;
    carGeo.attributes.position.needsUpdate = carGeo.attributes.color.needsUpdate = carGeo.attributes.aSize.needsUpdate = true;
    trGeo.attributes.position.needsUpdate = trGeo.attributes.color.needsUpdate = true;
    if (selected) { ring.position.set(selected.x, 1.5, -selected.y); ring.scale.setScalar(1 + .15 * Math.sin(t * 4)); }
    pin.scale.setScalar(1 + (t * .8 % 1) * 2.5); pin.material.opacity = 1 - (t * .8 % 1);

    if (flight) {
      flight.t += dt / flight.dur; const e = ease(Math.min(1, flight.t));
      // arc: lift the camera in the middle of the flight
      const lift = Math.sin(e * Math.PI) * flight.from.p.distanceTo(flight.to.p) * .25;
      camera.position.lerpVectors(flight.from.p, flight.to.p, e); camera.position.y += lift;
      controls.target.lerpVectors(flight.from.t, flight.to.t, e);
      camera.lookAt(controls.target);
      if (flight.t >= 1) { flight = null; controls.update(); }
    } else if (follow) {
      follow(dt, t, camera, controls);
    } else controls.update();
    composer.render();
    api.onFrame && api.onFrame(t);
    requestAnimationFrame(frame);
  }
  progress(1);
  requestAnimationFrame(frame);

  const api = {
    THREE, scene, camera, controls, fleet, metro, hubs: HUBS, me: ME, flyTo, pick, select, uni, bloom,
    get selected() { return selected; },
    setHover(c) { hovered = c; },
    setFollow(f) { follow = f; },
    setRunning(v) { running = v; if (v) clock.getDelta(); },
    setSimSpeed(v) { simSpeed = v; },
    project(x, y, h = 0) { v3.set(x, h, -y).project(camera); const r = canvas.getBoundingClientRect(); return { x: (v3.x * .5 + .5) * r.width, y: (-v3.y * .5 + .5) * r.height, behind: v3.z > 1 }; },
    stats() { let f = 0, b = 0, c = 0; for (const k of fleet.cars) k.state === 'free' ? f++ : k.state === 'busy' ? b++ : c++; return { free: f, busy: b, charge: c }; },
    onFrame: null,
  };
  return api;
}
