import re
p='city.js'; s=open(p,encoding='utf-8').read()
def rep(a,b):
    global s
    assert s.count(a)==1, a[:60]
    s=s.replace(a,b)

# ---------- shaders block ----------
i0=s.index('/* ---------------------------------------------------------------- shaders */')
i1=s.index('/* ---------------------------------------------------------------- geometry builders */')
SH=r'''/* ---------------------------------------------------------------- shaders */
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
        vec3 wall = alb*(amb + L*SODIUM*2.4*up);
        vec2 cell = vec2(floor(vU/3.0), floor((vW.y-.8)/3.3));
        vec2 f = vec2(fract(vU/3.0), fract((vW.y-.8)/3.3));
        float above = step(.5, cell.y);
        float win = step(.2,f.x)*step(f.x,.8)*step(.27,f.y)*step(f.y,.8)*above;
        float seam = (1.-smoothstep(0.,.03,f.y))*above;
        float r = hh(cell + vId*1.37);
        float on = step(.64 - .14*uNight, r);
        vec3 warm = mix(vec3(1.,.6,.27), vec3(1.,.82,.55), hh(cell*3.1+vId));
        vec3 tv = vec3(.5,.62,1.);
        vec3 wc = mix(warm, tv, step(.92, hh(cell.yx+vId*.7)));
        vec3 glass = vec3(.006,.008,.013) + L*SODIUM*.3*up;
        vec3 near = mix(wall*(1.-.4*seam), glass, win) + win*on*wc*(.45+.55*r)*1.1;
        vec3 far = mix(wall, glass, .34) + vec3(1.,.7,.42)*.085*step(1.6, vW.y);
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

'''
s=s[:i0]+SH+s[i1:]

# ---------- builders: lamps, parks, trees ----------
rep("/* ---------------------------------------------------------------- fleet */", r'''function parseParks(dv) {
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

/* ---------------------------------------------------------------- fleet */''')

# ---------- main: renderer, data, scene ----------
rep("renderer.setClearColor(C.sky);", "renderer.setClearColor(C.sky);\n  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.35;")
rep("uFog: { value: new THREE.Color(C.fog) }, uFogD: { value: 1 / 9000 },", "uFog: { value: new THREE.Color(.055, .042, .04) }, uFogD: { value: 1 / 10500 }, uLight: { value: null }, uLH: { value: 5800 },")
rep("const [rdv, bdv, wdv, metro] = await Promise.all([bin('data/roads.bin'), bin('data/buildings.bin'), bin('data/water.bin'), fetch('data/metro.json').then(r => r.json())]);",
    "const [rdv, bdv, wdv, pdv, metro] = await Promise.all([bin('data/roads.bin'), bin('data/buildings.bin'), bin('data/water.bin'), bin('data/parks.bin'), fetch('data/metro.json').then(r => r.json())]);")
rep("const R = parseRoads(rdv), B = parseBuildings(bdv), W = parseWater(wdv);", "const R = parseRoads(rdv), B = parseBuildings(bdv), W = parseWater(wdv), P = parseParks(pdv);")

a=s.index("  // ground\n"); b=s.index("  { const wm = new THREE.Mesh(buildWater(W)")
s=s[:a]+r'''  // street-light map: splat every lamp into a top-down texture once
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
'''+s[b:]
rep("{ const wm = new THREE.Mesh(buildWater(W), waterMat(uni)); wm.renderOrder = -1; scene.add(wm); }",
    "{ const wm = new THREE.Mesh(buildWater(W), waterMat(uni)); wm.renderOrder = -2; scene.add(wm); }")
rep("const roads = new THREE.Mesh(buildRoads(R), roadMat(uni)); roads.frustumCulled = false; scene.add(roads);",
    "const roads = new THREE.Mesh(buildRoads(R), roadMat(uni)); roads.frustumCulled = false; roads.renderOrder = -1; scene.add(roads);")
rep("const buildings = new THREE.Mesh(bGeo, buildingMat(uni)); scene.add(buildings);", r'''const buildings = new THREE.Mesh(bGeo, buildingMat(uni)); scene.add(buildings);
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
  }''')

# metro / hub beacons: subtler
rep("m4.makeScale(1, 220, 1);", "m4.makeScale(1, 150, 1);")
rep("gl_FragColor=vec4(vec3(.35,.6,1.)*a*.9,1.);", "gl_FragColor=vec4(vec3(.35,.6,1.)*a*.55,1.);")
rep("m4.makeScale(1, 420, 1);", "m4.makeScale(1, 280, 1);")
rep("gl_FragColor=vec4(vec3(.5,1.,.6)*a,1.);", "gl_FragColor=vec4(vec3(.5,1.,.6)*a*.75,1.);")

# cars: bodies + headlights + red tail-light streaks
rep("busy: new THREE.Color('#7fb4ff')", "busy: new THREE.Color('#dfe8ff')")
rep("  const carPts = new THREE.Points(carGeo, carMat); carPts.frustumCulled = false; scene.add(carPts);", r'''  const carPts = new THREE.Points(carGeo, carMat); carPts.frustumCulled = false; scene.add(carPts);
  const bodyGeo = new THREE.BoxGeometry(4.6, 1.45, 1.9); bodyGeo.translate(0, .95, 0);
  const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.ShaderMaterial({ uniforms: uni,
    vertexShader: `varying vec3 vW; varying vec3 vN; varying float vD; void main(){ vec4 w = modelMatrix*instanceMatrix*vec4(position,1.); vW=w.xyz;
      vN = normalize(mat3(instanceMatrix)*normal); vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `${FOG_GLSL} ${LIGHT_GLSL} varying vec3 vW; varying vec3 vN; varying float vD;
      void main(){ vec3 L = lmap(vW); vec3 n = normalize(vN); vec3 alb = vec3(.16,.16,.17);
        vec3 col = alb*(AMB*(.6+.8*max(n.y,0.)) + L*SODIUM*(1.2+1.6*max(n.y,0.)));
        gl_FragColor = vec4(fogMix(col, vD), 1.); }` }), COUNT);
  bodies.frustumCulled = false; scene.add(bodies);
  const bm4 = new THREE.Matrix4(), bq = new THREE.Quaternion(), bs = new THREE.Vector3(1, 1, 1), bp = new THREE.Vector3(), bax = new THREE.Vector3(0, 1, 0);''')
rep("      carPos[i * 3] = c.x; carPos[i * 3 + 1] = 2.5; carPos[i * 3 + 2] = -c.y;",
    "      carPos[i * 3] = c.x; carPos[i * 3 + 1] = 2.5; carPos[i * 3 + 2] = -c.y;\n      bq.setFromAxisAngle(bax, c.dir || 0); bp.set(c.x, 0, -c.y); bm4.compose(bp, bq, bs); bodies.setMatrixAt(i, bm4);")
rep("    carGeo.attributes.position.needsUpdate =", "    bodies.instanceMatrix.needsUpdate = true;\n    carGeo.attributes.position.needsUpdate =")
rep("      carSize[i] = c.state === 'free' ? 15 : c.state === 'charge' ? 10 : 9;", "      carSize[i] = c.state === 'free' ? 14 : c.state === 'charge' ? 9 : 6;")
rep("""          trCol[o] = C.busy.r * f1; trCol[o + 1] = C.busy.g * f1; trCol[o + 2] = C.busy.b * f1;
          trCol[o + 3] = C.busy.r * f2; trCol[o + 4] = C.busy.g * f2; trCol[o + 5] = C.busy.b * f2;""",
"""          trCol[o] = TAIL.r * f1; trCol[o + 1] = TAIL.g * f1; trCol[o + 2] = TAIL.b * f1;
          trCol[o + 3] = TAIL.r * f2; trCol[o + 4] = TAIL.g * f2; trCol[o + 5] = TAIL.b * f2;""")
rep("const TRAIL = 16;", "const TRAIL = 16; const TAIL = new THREE.Color(1, .1, .06);")
rep("    uni.uTime.value = t;", "    uni.uTime.value = t; sky.position.copy(camera.position);")
# bloom: realistic light, less haze
rep("new UnrealBloomPass(new THREE.Vector2(1, 1), mobile ? .6 : .8, .5, .3)", "new UnrealBloomPass(new THREE.Vector2(1, 1), mobile ? .5 : .65, .45, .55)")
open(p,'w',encoding='utf-8').write(s)
print('patched')
