import * as THREE from 'three';
import { levelForVolume, radiusAt, serverLiquidLevel } from './equipment-visuals.mjs';

const TAU = Math.PI * 2;
const clamp = (x, min = 0, max = 1) => Math.max(min, Math.min(max, x));
const random = n => {
  const x = Math.sin(n * 127.1 + 37.91) * 43758.5453;
  return x - Math.floor(x);
};

const mesh = (geometry, material) => new THREE.Mesh(geometry, material);
const lathe = (profile, material, segments = 64) =>
  mesh(new THREE.LatheGeometry(profile.map(([r,y]) => new THREE.Vector2(r,y)), segments), material);
function ring(radius, y, thickness, material, segments = 64) {
  const object = mesh(new THREE.TorusGeometry(radius, thickness, 7, segments), material);
  object.rotation.x = Math.PI / 2;
  object.position.y = y;
  return object;
}
function disk(radius, y, material, segments = 64) {
  const object = mesh(new THREE.CircleGeometry(radius, segments), material);
  object.rotation.x = -Math.PI / 2;
  object.position.y = y;
  return object;
}

// Thin-walled desktop dielectric. On phones, approximate grazing-angle
// reflections without reading a separate transmission buffer per frame.
function glassMaterial(kind = 'clear', transmission = false, thickness = .045) {
  const smoke = kind === 'smoke';
  const material = new THREE.MeshPhysicalMaterial({
    color: smoke ? 0xb6b8bd : 0xffffff,
    metalness: 0, roughness: smoke ? .13 : .055, ior: 1.46,
    specularIntensity: .84, envMapIntensity: 1.07,
    transparent:true, opacity:1, depthWrite:false,
    ...(transmission
      ? {transmission: .975, thickness, attenuationColor: smoke ? 0xa8a8ad : 0xf8f9fa,
        attenuationDistance: smoke ? .38 : 3.8}
      : {})
  });
  material.onBeforeCompile = shader => {
    // A thin glass wall is nearly clear face-on, but keeps its broad
    // reflected light cards and grazing reflections. On desktop the color
    // also carries Three's transmission-buffer distortion.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float edge = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.2);
float reflection = smoothstep(0.023, 0.18, max(max(totalSpecular.r, totalSpecular.g), totalSpecular.b));
diffuseColor.a = clamp(${smoke ? '0.15' : '0.083'} + 0.56 * edge + 0.79 * reflection, 0.0, 0.94);
outgoingLight += vec3(0.19) * edge;
#include <opaque_fragment>`
    );
  };
  material.customProgramCacheKey = () => `coffee-thin-dielectric-${smoke ? 'smoke' : 'clear'}`;
  return material;
}

function vesselMaterial(kind, transmission) {
  if (kind === 'glazed') return new THREE.MeshPhysicalMaterial({
    color:0xe1e3e5, roughness:.25, metalness:0, clearcoat:.60, clearcoatRoughness:.22,
    envMapIntensity:.82
  });
  if (kind === 'matte') return new THREE.MeshStandardMaterial({
    color:0xb8bcc1, roughness:.74, metalness:0, envMapIntensity:.60
  });
  return glassMaterial(kind, transmission);
}

// Procedural cellulose fibers and microtexture: no licensed external assets.
function grainTexture(kind) {
  const size=128, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  const paper=kind==='paper';
  for (let i=0; i<size*size; i++) {
    const v=random(i+1);
    const shade=paper ? 208 + 38*v : 24 + 57*v;
    image.data.set([shade, paper ? shade : shade*.59, paper ? shade : shade*.38, 255], i*4);
  }
  context.putImageData(image, 0, 0);
  if (paper) {
    context.lineWidth=.6;
    for(let i=0;i<540;i++) {
      const x=random(i+1031)*size, y=random(i+301)*size;
      const length=1+random(i+201)*5, theta=random(i+667)*TAU;
      context.strokeStyle=i%2?'rgba(255,255,255,.27)':'rgba(135,135,135,.16)';
      context.beginPath();
      context.moveTo(x,y);
      context.lineTo(x+length*Math.cos(theta),y+length*Math.sin(theta));
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(paper ? 5 : 3, paper ? 2 : 3);
  texture.anisotropy = 2;
  return texture;
}

/** Rings are wound from bottom to top for the exterior, top to bottom for the interior. */
function radialGeometry(rings, points, evaluate) {
  const positions=[], uvs=[], indices=[];
  for (let j=0;j<rings.length;j++) {
    for (let i=0;i<=points;i++) {
      const u=i/points, angle=u*TAU;
      const [r,y]=evaluate(rings[j],angle);
      positions.push(Math.cos(angle)*r,y,Math.sin(angle)*r);
      uvs.push(u,j/(rings.length-1));
      if(j<rings.length-1 && i<points) {
        const a=j*(points+1)+i, b=a+points+1;
        indices.push(a,b,a+1,a+1,b,b+1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // The seam has duplicated UVs but is a single smooth surface.
  const normals=geometry.attributes.normal;
  for(let row=0;row<rings.length;row++) {
    const a=row*(points+1), b=a+points;
    const x=normals.getX(a)+normals.getX(b);
    const y=normals.getY(a)+normals.getY(b);
    const z=normals.getZ(a)+normals.getZ(b);
    const length=Math.hypot(x,y,z)||1;
    normals.setXYZ(a,x/length,y/length,z/length);
    normals.setXYZ(b,x/length,y/length,z/length);
  }
  return geometry;
}

function filterGeometry(profile, pleats) {
  const floor=profile.floorY+.012, top=profile.rimY-(profile.id==='ud71'?.12:.075);
  const rings=Array.from({length:11},(_,i)=>[floor+(top-floor)*i/10,i/10]);
  return radialGeometry(rings,pleats?120:80,([y,v],angle)=>{
    // Keep the deepest pleat outside the water sleeve's .077 inset.
    const fold=pleats ? (.5+.5*Math.cos(angle*pleats)) * (.008+.042*v) : 0;
    return [radiusAt(profile.contour,y)-.025-fold,y+.011*v*(pleats?Math.cos(angle*pleats):0)];
  });
}

function fluteOffset(profile, v, angle, inner) {
  if (profile.id==='origami') return Math.cos(angle*20)*(.012+.037*v)*(inner ? .28 : 1);
  if (profile.id==='v60' && inner) {
    const spiral=Math.max(0,Math.cos(angle*12-v*4.5));
    return -.044*spiral**5*Math.sin(Math.PI*v);
  }
  if(profile.id==='crystalEye' || profile.id==='deep27') {
    const end=1-clamp((v-.79)/.16);
    const ribs=Math.cos(angle*profile.flutes-(profile.id==='crystalEye'?Math.min(.36,v)*2.6:0));
    return ribs*end*(inner ? .019 : .029)*clamp(v*5);
  }
  if(profile.id==='ud71') {
    // Taper vertical flutes smoothly into the clear, continuous rolled rim.
    const flutes=(.5+.5*Math.cos(angle*18))**2;
    const taper=Math.sin(Math.PI*clamp((v+.09)/1.02))**.78;
    return flutes*taper*(inner ? .021 : .057);
  }
  return 0;
}

function dripperShell(profile) {
  const {floorY,rimY,contour,thickness}=profile;
  const sample=Array.from({length:22},(_,i)=>floorY+(rimY-floorY)*i/21);
  const rings=[
    ...sample.map((y,i)=>[y-(i===0?.063:0),y,thickness,false]),
    [rimY+.014,rimY,thickness*.70,false],
    [rimY+.012,rimY,.012,true],
    ...[...sample].reverse().map(y=>[y,y,0,true]),
    [floorY-.063,floorY,thickness,false]
  ];
  return radialGeometry(rings,120,([y,reference,offset,inner],angle)=>{
    const v=(reference-floorY)/(rimY-floorY);
    const r=radiusAt(contour,reference)+offset+fluteOffset(profile,v,angle,inner);
    return [r,y];
  });
}

function serverShell(profile) {
  const {contour}=profile;
  const last=contour.at(-1)[0], floor=profile.bottomY;
  const thickness=profile.material==='glazed'?.067:.033;
  const rings=[
    [.07,0], [.07,contour[0][1]-.04],
    ...contour.map(([y,r])=>[y-.055,r+thickness]),
    [last+.012,contour.at(-1)[1]+thickness*.80],
    [last+.011,contour.at(-1)[1]-.006],
    ...[...contour].reverse(),
    [floor,.001]
  ];
  return radialGeometry(rings,72,([y,r],angle)=>{
    const spout=profile.spout? Math.pow(Math.max(0,-Math.cos(angle)),32)*clamp((y-1.31)/.17):0;
    return [r+spout*.12,y+spout*.025];
  });
}

function handle(material, from, to, reach, thickness) {
  const [x0,y0]=from, [x1,y1]=to;
  const curve=new THREE.CubicBezierCurve3(
    new THREE.Vector3(x0,y0,0), new THREE.Vector3(reach,y0+.13,0),
    new THREE.Vector3(reach,y1-.02,0), new THREE.Vector3(x1,y1,0)
  );
  return mesh(new THREE.TubeGeometry(curve,28,thickness,9,false),material);
}

function beakerTicks(material) {
  // Frosted, decorative graduation marks. The labels in the dock are the meter.
  const positions=[], normals=[];
  for(let i=0;i<7;i++) {
    const z=.645 + i*.003, y=.34 + .13*i, width=i%2===0?.105:.067;
    positions.push(-width,y,z,0,y,z,0,y+.009,z,-width,y,z,0,y+.009,z,-width,y+.009,z);
    for(let n=0;n<6;n++) normals.push(0,0,1);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  return mesh(geometry,material);
}

export function createVessel({dripper,server,pleats}, {transmission=false}={}) {
  const group=new THREE.Group();
  const serverMaterial=vesselMaterial(server.material,transmission);
  const collector=mesh(serverShell(server),serverMaterial);
  collector.renderOrder=11;
  group.add(collector);
  if(server.material==='clear') {
    const foot=ring(server.contour[0][1]-.005,server.bottomY-.042,.011,serverMaterial);
    foot.renderOrder=11;
    group.add(foot);
  }
  if(server.handle) {
    const curvedHandle=handle(
      server.material==='clear'?glassMaterial('clear',transmission,.029):serverMaterial,
      [radiusAt(server.contour,1.17)+.014,1.17],
      [radiusAt(server.contour,.37)+.016,.37],
      server.id==='ceramic'?1.38:1.55,server.id==='ceramic'?.082:.052
    );
    curvedHandle.renderOrder=11;
    group.add(curvedHandle);
  }
  if(server.markings) {
    const ticks=beakerTicks(new THREE.MeshBasicMaterial({color:0xe9ecef,transparent:true,opacity:.50,depthWrite:false}));
    ticks.renderOrder=13;
    group.add(ticks);
  }

  const standMaterial=new THREE.MeshStandardMaterial({color:0x151515,roughness:.46,metalness:.08});
  const support=dripper.baseRadius;
  const top=dripper.floorY-.078;
  group.add(lathe([[.14,1.49],[support-.018,1.49],[support,1.52],
    [support,1.56],[support-.024,1.58],[.32,top],[.16,top],[.14,1.49]],standMaterial));
  const outletMaterial=new THREE.MeshStandardMaterial({color:0x101113,roughness:.96,side:THREE.DoubleSide});
  for(let i=0;i<dripper.outlets;i++) {
    const angle=i*TAU/dripper.outlets;
    const outlet=disk(dripper.outlets===1?.083:.036,dripper.drainY-.012,outletMaterial,20);
    outlet.position.x=Math.cos(angle)*dripper.outletRadius;
    outlet.position.z=Math.sin(angle)*dripper.outletRadius;
    group.add(outlet);
  }

  // An alpha/Fresnel shell keeps the pleated paper and moving surface visible.
  const brewerMaterial=vesselMaterial(dripper.material);
  const body=mesh(dripperShell(dripper),brewerMaterial);
  body.renderOrder=12;
  group.add(body);
  if(dripper.handle) {
    group.add(handle(brewerMaterial,[1.03,2.89],[.78,2.48],1.61,.049));
  }

  const fibers=grainTexture('paper');
  const paper=new THREE.MeshStandardMaterial({
    map:fibers,bumpMap:fibers,bumpScale:.006,color:0xe5e3e0,roughness:.95,side:THREE.DoubleSide
  });
  const paperWall=mesh(filterGeometry(dripper,pleats),paper);
  const floorRadius=radiusAt(dripper.contour,dripper.floorY)-.023;
  group.add(paperWall,disk(floorRadius,dripper.floorY+.014,paper));
  group.userData.paperMaterial=paper;
  return group;
}

// A small dynamic sleeve: no allocations or shader variant changes during
// playback. Its side follows the selected interior contour; the top is separate.
const SLEEVE_ROWS=14;
const SLEEVE_SEGMENTS=64;
function createSleeve(material) {
  const rings=Array.from({length:SLEEVE_ROWS+1},(_,i)=>[i/SLEEVE_ROWS]);
  const geometry=radialGeometry(rings,SLEEVE_SEGMENTS,([v])=>[1,v]);
  geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
  const object=mesh(geometry,material);
  object.frustumCulled=false;
  return object;
}

function fillSleeve(object, contour, bottom, top, inset) {
  const now=object.userData;
  if(now.bottom===bottom && Math.abs((now.top??-1)-top)<.0005) return;
  now.bottom=bottom;
  now.top=top;
  const pos=object.geometry.attributes.position;
  for(let row=0;row<=SLEEVE_ROWS;row++) {
    const y=bottom+(top-bottom)*row/SLEEVE_ROWS;
    const r=Math.max(.01,radiusAt(contour,y)-inset);
    for(let i=0;i<=SLEEVE_SEGMENTS;i++) {
      const angle=i/SLEEVE_SEGMENTS*TAU;
      pos.setXYZ(row*(SLEEVE_SEGMENTS+1)+i,Math.cos(angle)*r,y,Math.sin(angle)*r);
    }
  }
  pos.needsUpdate=true;
  object.geometry.computeVertexNormals();
}

export function createCoffee(profile) {
  const group=new THREE.Group();
  const bedMap=grainTexture('coffee');
  const bedMaterial=new THREE.MeshStandardMaterial({
    map:bedMap,bumpMap:bedMap,bumpScale:.028,color:0xd5b99a,roughness:.95
  });
  const bed=createSleeve(bedMaterial);
  const bedTop=disk(1,0,bedMaterial);
  group.add(bed,bedTop);

  // Deterministic GPU instancing keeps the surface grains to one draw call.
  const particles=new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(.012,0),new THREE.MeshStandardMaterial({roughness:.84,color:0xffffff}),720
  );
  const granules=Array.from({length:particles.count},(_,i)=>({
    angle:random(i+2)*TAU,radial:Math.sqrt(random(i+133)),size:.46+random(i+401)*.85,
    offset:random(i+703)*.013,float:random(i+1000),phase:random(i+2000)*TAU
  }));
  const dark=new THREE.Color(0x170d08), light=new THREE.Color(0x68462d);
  for(let i=0;i<particles.count;i++) particles.setColorAt(i,dark.clone().lerp(light,random(i+991)));
  particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  particles.frustumCulled=false;
  group.add(particles);

  const water=new THREE.MeshPhysicalMaterial({
    color:0x451f0d,transparent:true,opacity:.65,depthWrite:false,roughness:.20,
    metalness:0,clearcoat:.50,envMapIntensity:.89
  });
  const volume=createSleeve(water);
  volume.renderOrder=3;
  group.add(volume);
  const surface=disk(1,0,new THREE.MeshPhysicalMaterial({
    color:0x351909,transparent:true,opacity:.83,depthWrite:false,roughness:.24,
    metalness:0,clearcoat:.57,envMapIntensity:1
  }));
  surface.renderOrder=4;
  group.add(surface);

  const collected=new THREE.MeshPhysicalMaterial({
    color:0x321a10,roughness:.18,metalness:0,clearcoat:.86,envMapIntensity:1.08
  });
  const serverCoffee=createSleeve(collected);
  const collectedTop=disk(1,0,new THREE.MeshPhysicalMaterial({
    color:0x4b2511,roughness:.14,metalness:0,clearcoat:.90,envMapIntensity:1.15
  }));
  group.add(serverCoffee,collectedTop);

  const bubbles=new THREE.InstancedMesh(new THREE.SphereGeometry(.013,8,6),
    new THREE.MeshPhysicalMaterial({color:0xb88b60,roughness:.24,clearcoat:1,metalness:0}),76);
  bubbles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bubbles.frustumCulled=false;
  group.add(bubbles);

  const ripples=Array.from({length:4},()=>{
    const object=ring(1,0,.004,new THREE.MeshBasicMaterial({
      color:0xffddb5,transparent:true,opacity:0,depthWrite:false
    }),40);
    object.renderOrder=6;
    group.add(object);
    return object;
  });
  return {group,profile,bed,bedTop,particles,granules,volume,surface,serverCoffee,collectedTop,bubbles,ripples,
    dummy:new THREE.Object3D()};
}

function setDisk(disk, radius, y) {
  disk.position.y=y;
  disk.scale.set(radius,radius,1);
}

export function updateCoffee(coffee,state) {
  const {dripper,server,pleats}=coffee.profile;
  const dose=Number.isFinite(state.coffeeG) ? state.coffeeG : 6;
  // Camera-only idle motion need not rebuild identical grain matrices.
  if(state.idle && coffee.idleLiquid && coffee.idleDose===dose) return coffee.idleLiquid;
  const t=state.t??0;
  const retained=clamp(state.retainedFraction??0);
  const bloom=clamp(state.bloom??0);
  const stirring=clamp((state.swirl??0)*.85+(state.stream??0)*.35);
  const wet=(state.pooledG??0)>(state.surfaceClearG??.25);
  const inset=pleats?.077:.036;
  const floorY=dripper.floorY+.018;
  const ceiling=dripper.rimY-.12;
  const bedVolume=clamp(dose,.1,120)*.072*(1+.15*retained+.12*bloom);
  // The rendered volume comes from model mass. The geometry and unit scale
  // here are illustrative; they do not modify the independent water solver.
  const bedY=levelForVolume(dripper.contour,floorY,ceiling-.12,bedVolume,inset);
  const surfaceY=wet
    ? levelForVolume(dripper.contour,bedY,ceiling,Math.max(0,state.pooledG??0)*.024,inset)
    : bedY;
  const bedRadius=radiusAt(dripper.contour,bedY)-inset;
  const surfaceRadius=radiusAt(dripper.contour,surfaceY)-inset;
  fillSleeve(coffee.bed,dripper.contour,floorY,bedY,inset);
  setDisk(coffee.bedTop,bedRadius,bedY+.001);
  coffee.bed.material.color.setHex(0xd5b99a).multiplyScalar(1-.43*retained);

  coffee.volume.visible=coffee.surface.visible=wet;
  if(wet) {
    fillSleeve(coffee.volume,dripper.contour,bedY,surfaceY,inset);
    setDisk(coffee.surface,surfaceRadius,surfaceY+.003);
    coffee.surface.material.roughness=.22+stirring*.12;
  }

  const liquidY=serverLiquidLevel(server,state.drainedG??0);
  coffee.serverCoffee.visible=coffee.collectedTop.visible=liquidY>server.bottomY+.001;
  if(coffee.serverCoffee.visible) {
    fillSleeve(coffee.serverCoffee,server.contour,server.bottomY,liquidY,.01);
    setDisk(coffee.collectedTop,radiusAt(server.contour,liquidY)-.01,liquidY+.001);
  }

  const {dummy}=coffee;
  const visibleParticles=wet?720:580;
  coffee.particles.count=visibleParticles;
  for(let i=0;i<visibleParticles;i++) {
    const g=coffee.granules[i];
    const floating=wet?clamp((g.float-.24)*1.4+stirring*.5):0;
    const angle=g.angle+t*(.009+stirring*.07)*floating;
    const radial=g.radial*(bedRadius+(surfaceRadius-bedRadius)*floating)*.98;
    const lift=(surfaceY-bedY)*floating+stirring*.018*Math.sin(t*.9+g.phase)*floating;
    dummy.position.set(Math.cos(angle)*radial,bedY+g.offset+lift,Math.sin(angle)*radial);
    dummy.rotation.set(g.phase,t*.06*floating+g.angle,g.angle);
    dummy.scale.setScalar(g.size*(1+retained*.09));
    dummy.updateMatrix();
    coffee.particles.setMatrixAt(i,dummy.matrix);
  }
  coffee.particles.instanceMatrix.needsUpdate=true;

  coffee.bubbles.visible=retained>.01 && (bloom>.002 || stirring>.002);
  if(coffee.bubbles.visible) {
    for(let i=0;i<coffee.bubbles.count;i++) {
      const angle=random(i+1770)*TAU+t*.03;
      const r=Math.sqrt(random(i+1430))*Math.max(.01,surfaceRadius-.02);
      const life=(t*.11+random(i+1330))%1;
      const strength=Math.max(bloom*.75,stirring*.35)*Math.sin(life*Math.PI);
      dummy.position.set(Math.cos(angle)*r,surfaceY+.009,Math.sin(angle)*r);
      dummy.scale.setScalar(strength*(.3+random(i+330)*1.3));
      dummy.updateMatrix();
      coffee.bubbles.setMatrixAt(i,dummy.matrix);
    }
    coffee.bubbles.instanceMatrix.needsUpdate=true;
  }
  coffee.ripples.forEach((object,i)=>{
    const progress=(t*.16+i/4)%1;
    object.visible=wet && stirring>.01;
    object.position.y=surfaceY+.008;
    object.scale.setScalar(.022+progress*surfaceRadius*.94);
    object.material.opacity=(1-progress)*stirring*.25;
  });
  const liquid={surfaceY,surfaceRadius,liquidY};
  coffee.idleDose=dose;
  coffee.idleLiquid=state.idle ? liquid : null;
  return liquid;
}

const JET_SEGMENTS=20;
const JET_SIDES=9;

function jetGeometry() {
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(
    new Float32Array((JET_SEGMENTS+1)*JET_SIDES*3),3).setUsage(THREE.DynamicDrawUsage));
  const indices=[];
  for(let i=0;i<JET_SEGMENTS;i++) {
    for(let side=0;side<JET_SIDES;side++) {
      const a=i*JET_SIDES+side,b=i*JET_SIDES+(side+1)%JET_SIDES;
      indices.push(a,b,a+JET_SIDES,b,b+JET_SIDES,a+JET_SIDES);
    }
  }
  geometry.setIndex(indices);
  return geometry;
}

export function createStream() {
  const group=new THREE.Group();
  const jetMaterial=new THREE.MeshPhysicalMaterial({
    color:0xf0f2f4,clearcoat:1,roughness:.12,metalness:0,
    transparent:true,opacity:.65,depthWrite:false,envMapIntensity:1.2,side:THREE.DoubleSide
  });
  const dripMaterial=new THREE.MeshPhysicalMaterial({
    color:0x8c4719,clearcoat:1,roughness:.13,transparent:true,opacity:.88,depthWrite:false
  });
  const stream=mesh(jetGeometry(),jetMaterial);
  const drops=new THREE.InstancedMesh(new THREE.SphereGeometry(.025,8,6),dripMaterial,12);
  stream.frustumCulled=false;
  drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  drops.frustumCulled=false;
  stream.renderOrder=15;
  drops.renderOrder=15;
  group.add(stream,drops);
  return {group,stream,drops,dummy:new THREE.Object3D(),center:new THREE.Vector3(),
    tangent:new THREE.Vector3(),normal:new THREE.Vector3(),binormal:new THREE.Vector3()};
}

export function updateStream(visual,state,{surfaceY,surfaceRadius,liquidY},dripper) {
  const {stream,drops,dummy,center,tangent,normal,binormal}=visual;
  const amount=clamp(state.stream??0);
  const t=state.t??0;
  stream.visible=amount>.005;
  if(stream.visible) {
    // Pours remain continuous and land inside the selected dripper's bed.
    const spread=Math.min(.26,surfaceRadius*.62);
    const targetX=Math.sin(t*.38)*spread, targetZ=Math.cos(t*.38)*spread*.73;
    const deltaY=surfaceY-4.32;
    const attribute=stream.geometry.attributes.position;
    for(let i=0;i<=JET_SEGMENTS;i++) {
      const f=i/JET_SEGMENTS;
      center.set(-.22*(1-f)+targetX*f,4.32+deltaY*(f*.25+f*f*.75),-.08*(1-f)+targetZ*f);
      tangent.set(.22+targetX,deltaY*(.25+1.5*f),.08+targetZ).normalize();
      normal.set(1,0,0).cross(tangent).normalize();
      binormal.crossVectors(tangent,normal).normalize();
      const radius=(.014+.010*amount)*Math.sqrt(1-.32*f);
      for(let side=0;side<JET_SIDES;side++) {
        const angle=side/JET_SIDES*TAU;
        const c=Math.cos(angle)*radius,s=Math.sin(angle)*radius;
        attribute.setXYZ(i*JET_SIDES+side,center.x+normal.x*c+binormal.x*s,
          center.y+normal.y*c+binormal.y*s,center.z+normal.z*c+binormal.z*s);
      }
    }
    attribute.needsUpdate=true;
    stream.geometry.computeVertexNormals();
  }

  const drain=Math.max(0,state.drain??0);
  drops.visible=drain>.006;
  if(drops.visible) {
    const count=Math.max(1,Math.min(12,Math.ceil(drain*4)));
    drops.count=count;
    for(let i=0;i<count;i++) {
      const angle=(i%dripper.outlets)*TAU/dripper.outlets;
      const phase=(t*(.62+Math.min(drain,3)*.45)+i/count)%1;
      dummy.position.set(Math.cos(angle)*dripper.outletRadius,
        dripper.drainY-(dripper.drainY-liquidY)*phase*phase,Math.sin(angle)*dripper.outletRadius);
      dummy.rotation.set(0,0,0);
      const s=.55+Math.min(1,drain*.3);
      dummy.scale.set(s,s*(1.05+phase*.9),s);
      dummy.updateMatrix();
      drops.setMatrixAt(i,dummy.matrix);
    }
    drops.instanceMatrix.needsUpdate=true;
  }
}
